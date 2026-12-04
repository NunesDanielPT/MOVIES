package pt.moviesflix.core

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.view.Gravity
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.io.IOException

/**
 * Atualizações da app a partir das releases do GitHub (tv-latest / mobile-latest).
 * O número da build (GitHub Actions) é o versionCode e vem no título da release: "… (build 123)".
 *
 * O Android não deixa uma app instalada fora da Play Store instalar-se sem perguntar: a app descarrega
 * o APK e abre o ecrã "Instalar atualização?" (na 1.ª vez pede para permitir "Instalar apps desconhecidas").
 */
object Updater {
    private const val REPO = "NunesDanielPT/MOVIES"
    private const val CHECK_EVERY_MS = 6 * 3600 * 1000L
    private const val SNOOZE_MS = 24 * 3600 * 1000L

    data class Release(val build: Int, val url: String, val size: Long, val name: String)

    private fun prefs(ctx: Context) = ctx.getSharedPreferences("moviesflix.update", Context.MODE_PRIVATE)

    /** última release publicada para este canal ("tv-latest" ou "mobile-latest") */
    suspend fun latest(tag: String): Release? = withContext(Dispatchers.IO) {
        val req = Request.Builder()
            .url("https://api.github.com/repos/$REPO/releases/tags/$tag")
            .header("Accept", "application/vnd.github+json")
            .header("User-Agent", "MOVIESFLIX-updater")
            .build()
        Api.http.newCall(req).execute().use { r ->
            if (r.code == 404) return@withContext null
            if (!r.isSuccessful) throw IOException("O GitHub respondeu ${r.code}")
            val o = JSONObject(r.body?.string() ?: "{}")
            val name = o.optString("name")
            val build = Regex("build (\\d+)").find(name)?.groupValues?.get(1)?.toIntOrNull() ?: return@withContext null
            val asset = o.optJSONArray("assets")?.objects()?.firstOrNull { it.optString("name").endsWith(".apk", true) }
                ?: return@withContext null
            Release(build, asset.optString("browser_download_url"), asset.optLong("size"), name)
        }
    }

    /** no arranque: verifica no máximo a cada 6 h e não insiste na mesma versão durante 24 h depois de "Agora não" */
    fun checkOnStart(act: AppCompatActivity, tag: String, currentBuild: Int) {
        if (currentBuild <= 1) return // compilações locais (sem número do GitHub Actions)
        val p = prefs(act)
        val now = System.currentTimeMillis()
        if (now - p.getLong("last_check", 0) < CHECK_EVERY_MS) return
        act.lifecycleScope.launch {
            val rel = try { latest(tag) } catch (_: Exception) { null } ?: return@launch
            p.edit().putLong("last_check", now).apply()
            if (rel.build <= currentBuild) return@launch
            if (p.getInt("snoozed_build", 0) == rel.build && now - p.getLong("snoozed_at", 0) < SNOOZE_MS) return@launch
            if (!act.isFinishing) offer(act, rel, currentBuild)
        }
    }

    /** botão "Procurar atualizações" */
    fun checkNow(act: AppCompatActivity, tag: String, currentBuild: Int) {
        toast(act, "A procurar atualizações…")
        act.lifecycleScope.launch {
            val rel = try { latest(tag) } catch (e: Exception) {
                toast(act, "Não foi possível verificar: ${e.message}"); return@launch
            }
            prefs(act).edit().putLong("last_check", System.currentTimeMillis()).apply()
            when {
                rel == null -> toast(act, "Ainda não há versões publicadas")
                rel.build <= currentBuild -> AlertDialog.Builder(act)
                    .setTitle("Está atualizado")
                    .setMessage("Já tens a versão mais recente (build $currentBuild).")
                    .setPositiveButton("OK", null)
                    .show()
                else -> offer(act, rel, currentBuild)
            }
        }
    }

    private fun offer(act: AppCompatActivity, rel: Release, currentBuild: Int) {
        val mb = if (rel.size > 0) " (%.1f MB)".format(rel.size / 1_048_576.0).replace('.', ',') else ""
        AlertDialog.Builder(act)
            .setTitle("Nova versão disponível")
            .setMessage("Há uma versão nova da app: build ${rel.build} (tens a build $currentBuild).\n\nQueres descarregar e instalar agora$mb?")
            .setPositiveButton("Atualizar") { _, _ -> download(act, rel) }
            .setNegativeButton("Agora não") { _, _ ->
                prefs(act).edit().putInt("snoozed_build", rel.build).putLong("snoozed_at", System.currentTimeMillis()).apply()
            }
            .show()
            .getButton(AlertDialog.BUTTON_POSITIVE)?.requestFocus() // TV: foco no botão certo
    }

    private fun dir(ctx: Context): File =
        File(ctx.getExternalFilesDir(null) ?: ctx.cacheDir, "updates").apply { mkdirs() }

    private fun download(act: AppCompatActivity, rel: Release) {
        val d = act.resources.displayMetrics.density
        val bar = ProgressBar(act, null, android.R.attr.progressBarStyleHorizontal).apply { max = 100; isIndeterminate = rel.size <= 0 }
        val label = TextView(act).apply { text = "A descarregar…"; gravity = Gravity.CENTER; setPadding(0, (8 * d).toInt(), 0, 0) }
        val box = LinearLayout(act).apply {
            orientation = LinearLayout.VERTICAL
            setPadding((24 * d).toInt(), (16 * d).toInt(), (24 * d).toInt(), (8 * d).toInt())
            addView(bar); addView(label)
        }
        var job: kotlinx.coroutines.Job? = null
        val dialog = AlertDialog.Builder(act)
            .setTitle("Atualizar MOVIESFLIX")
            .setView(box)
            .setCancelable(false)
            .setNegativeButton("Cancelar") { _, _ -> job?.cancel() }
            .show()
        job = act.lifecycleScope.launch {
            val file = File(dir(act), "MOVIESFLIX-${rel.build}.apk")
            try {
                if (!(file.exists() && rel.size > 0 && file.length() == rel.size)) {
                    withContext(Dispatchers.IO) {
                        dir(act).listFiles()?.forEach { it.delete() } // versões antigas
                        val tmp = File(dir(act), "download.part")
                        val req = Request.Builder().url(rel.url).header("User-Agent", "MOVIESFLIX-updater").build()
                        Api.http.newCall(req).execute().use { r ->
                            if (!r.isSuccessful) throw IOException("Falhou o download (${r.code})")
                            val body = r.body ?: throw IOException("Resposta vazia")
                            val total = body.contentLength().takeIf { it > 0 } ?: rel.size
                            body.byteStream().use { input ->
                                tmp.outputStream().use { out ->
                                    val buf = ByteArray(64 * 1024)
                                    var done = 0L
                                    var lastPct = -1
                                    while (true) {
                                        ensureActive()
                                        val n = input.read(buf)
                                        if (n < 0) break
                                        out.write(buf, 0, n)
                                        done += n
                                        if (total > 0) {
                                            val pct = (done * 100 / total).toInt()
                                            if (pct != lastPct) {
                                                lastPct = pct
                                                withContext(Dispatchers.Main) {
                                                    bar.isIndeterminate = false
                                                    bar.progress = pct
                                                    label.text = "A descarregar… $pct%"
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        if (!tmp.renameTo(file)) throw IOException("Não foi possível guardar o APK")
                    }
                }
                dialog.dismiss()
                install(act, file)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                dialog.dismiss()
                AlertDialog.Builder(act).setTitle("Erro na atualização").setMessage(e.message ?: "Erro").setPositiveButton("OK", null).show()
            }
        }
    }

    /** abre o instalador do Android (pedindo antes a autorização "Instalar apps desconhecidas", se faltar) */
    private fun install(act: Activity, file: File) {
        if (Build.VERSION.SDK_INT >= 26 && !act.packageManager.canRequestPackageInstalls()) {
            AlertDialog.Builder(act)
                .setTitle("Falta uma autorização")
                .setMessage("Para instalar a atualização, permite que o MOVIESFLIX instale apps (\"Instalar apps desconhecidas\"). Depois volta aqui e carrega em Instalar.")
                .setPositiveButton("Instalar") { _, _ -> install(act, file) }
                .setNeutralButton("Abrir definições") { _, _ ->
                    openUnknownSources(act)
                    // volta a mostrar este pedido para continuar depois de dar a autorização
                    act.window.decorView.postDelayed({ if (!act.isFinishing) install(act, file) }, 800)
                }
                .setNegativeButton("Cancelar", null)
                .show()
            return
        }
        val uri = if (Build.VERSION.SDK_INT >= 24) FileProvider.getUriForFile(act, "${act.packageName}.updates", file) else Uri.fromFile(file)
        val i = Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            act.startActivity(i)
        } catch (_: ActivityNotFoundException) {
            toast(act, "Este aparelho não tem instalador de apps disponível")
        }
    }

    private fun openUnknownSources(act: Activity) {
        val tries = listOfNotNull(
            if (Build.VERSION.SDK_INT >= 26) Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${act.packageName}")) else null,
            Intent(Settings.ACTION_SECURITY_SETTINGS),
            Intent(Settings.ACTION_SETTINGS),
        )
        for (i in tries) {
            try { act.startActivity(i); return } catch (_: Exception) { }
        }
        toast(act, "Abre Definições → Apps → MOVIESFLIX → Instalar apps desconhecidas")
    }

    private fun toast(ctx: Context, msg: String) = Toast.makeText(ctx, msg, Toast.LENGTH_LONG).show()
}
