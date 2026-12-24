package pt.moviesflix.core

import android.app.Activity
import android.content.Context
import android.os.Build
import androidx.appcompat.app.AlertDialog
import java.io.PrintWriter
import java.io.StringWriter

/**
 * Quando a app fecha sozinha (crash), guarda o motivo e mostra-o da próxima vez que abrir —
 * assim basta uma fotografia do ecrã para se saber o que falhou (sem cabos nem adb).
 */
object CrashLog {
    private const val PREFS = "moviesflix_crash"
    private const val KEY = "last"

    fun install(ctx: Context, version: String) {
        val app = ctx.applicationContext
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, e ->
            try {
                val sw = StringWriter()
                e.printStackTrace(PrintWriter(sw))
                val text = "Versão $version · Android ${Build.VERSION.RELEASE} · ${Build.MANUFACTURER} ${Build.MODEL}\n" +
                    "Ecrã: ${thread.name}\n\n" + summarize(sw.toString())
                // commit (não apply): o processo vai morrer a seguir
                app.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, text).commit()
            } catch (_: Throwable) { }
            previous?.uncaughtException(thread, e)
        }
    }

    /** a 1.ª linha de cada causa e as linhas do código da app (o resto do Android é ruído) */
    private fun summarize(trace: String): String {
        val out = mutableListOf<String>()
        var others = 0
        for (line in trace.lines()) {
            val t = line.trim()
            when {
                t.isEmpty() -> continue
                !t.startsWith("at ") -> { out += t.take(300); others = 0 }
                t.contains("pt.moviesflix") -> out += "  $t"
                others++ < 2 -> out += "  $t"
            }
            if (out.size >= 40) break
        }
        return out.joinToString("\n")
    }

    /** se a app fechou da última vez, mostra o motivo (uma vez) */
    fun showIfAny(act: Activity) {
        val prefs = act.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val text = prefs.getString(KEY, null) ?: return
        prefs.edit().remove(KEY).apply()
        try {
            AlertDialog.Builder(act)
                .setTitle("A app fechou da última vez")
                .setMessage("Tira uma fotografia a isto e envia ao administrador:\n\n$text")
                .setPositiveButton("OK", null)
                .show()
        } catch (_: Exception) { }
    }
}
