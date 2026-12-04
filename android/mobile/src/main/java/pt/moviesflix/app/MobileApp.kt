package pt.moviesflix.app

import android.app.Activity
import android.app.Application
import android.content.Context
import android.content.Intent
import android.graphics.LinearGradient
import android.graphics.Shader
import android.view.View
import android.widget.ImageView
import android.widget.TextView
import android.widget.Toast
import com.bumptech.glide.Glide
import org.json.JSONObject
import pt.moviesflix.core.*

class MobileApp : Application() {
    override fun onCreate() {
        super.onCreate()
        Api.init(this)
        // imagens pelo mesmo cliente HTTPS (raízes incluídas + Conscrypt)
        com.bumptech.glide.Glide.get(this).registry.replace(
            com.bumptech.glide.load.model.GlideUrl::class.java,
            java.io.InputStream::class.java,
            com.bumptech.glide.integration.okhttp3.OkHttpUrlLoader.Factory(Api.http),
        )
    }
}

/** "A minha lista" partilhada entre ecrãs */
object Store {
    var listKeys: Set<String> = emptySet()

    suspend fun refreshList() {
        if (!Api.prefs.loggedIn) { listKeys = emptySet(); return }
        listKeys = try { Api.arr("/me/list/keys").strings().toSet() } catch (e: Exception) { listKeys }
    }

    /** devolve true se ficou na lista */
    suspend fun toggle(key: String): Boolean {
        if (!Api.prefs.loggedIn) throw ApiException(401, "Inicia sessão para usar a tua lista")
        val has = key in listKeys
        if (has) Api.call("/me/list?key=${Api.enc(key)}", "DELETE")
        else Api.call("/me/list", "POST", JSONObject().put("key", key))
        listKeys = if (has) listKeys - key else listKeys + key
        return !has
    }
}

/** dados de uma série + episódio a retomar */
class SeriesInfo(
    val json: JSONObject,
    val seasons: List<Pair<Int, List<JSONObject>>>,
    val progress: Map<String, Pair<Int, Int>>,
    val targetId: String?,
    val resume: Boolean,
) {
    val all: List<JSONObject> get() = seasons.flatMap { it.second }
    fun code(id: String?): String {
        val e = all.firstOrNull { it.s("id") == id } ?: return ""
        return "T${e.n("season")}:E${e.n("episode")}"
    }
}

object Resume {
    fun started(pos: Int, dur: Int) = pos > 20 && (dur == 0 || pos < dur * 0.93)
    fun finished(pos: Int, dur: Int) = dur > 0 && pos >= dur * 0.93

    suspend fun progress(id: String): Pair<Int, Int> {
        if (!Api.prefs.loggedIn) return 0 to 0
        return try {
            val p = Api.obj("/me/progress/${Api.enc(id)}")
            p.n("position") to p.n("duration")
        } catch (e: Exception) { 0 to 0 }
    }

    suspend fun series(key: String): SeriesInfo {
        val s = Api.obj("/series/${Api.enc(key)}")
        val seasons = (s.optJSONArray("seasons")?.objects() ?: emptyList()).map { se ->
            se.n("season") to (se.optJSONArray("episodes")?.objects() ?: emptyList())
        }.filter { it.second.isNotEmpty() }
        val all = seasons.flatMap { it.second }
        var progress = emptyMap<String, Pair<Int, Int>>()
        if (Api.prefs.loggedIn && all.isNotEmpty()) {
            try {
                val ids = all.mapNotNull { it.s("id") }.take(500)
                val p = Api.call("/me/progress?ids=" + ids.joinToString(",") { Api.enc(it) }) as? JSONObject
                if (p != null) progress = p.keys().asSequence().associateWith { k ->
                    val o = p.optJSONObject(k) ?: JSONObject()
                    o.n("position") to o.n("duration")
                }
            } catch (_: Exception) { }
        }
        var target = all.firstOrNull()
        var resume = false
        val lastIdx = all.indexOfLast { (progress[it.s("id")]?.first ?: 0) > 20 }
        if (lastIdx >= 0) {
            val (pos, dur) = progress[all[lastIdx].s("id")] ?: (0 to 0)
            if (finished(pos, dur) && lastIdx + 1 < all.size) target = all[lastIdx + 1]
            else { target = all[lastIdx]; resume = !finished(pos, dur) }
        }
        return SeriesInfo(s, seasons, progress, target?.s("id"), resume)
    }
}

object Nav {
    fun detail(ctx: Context, c: Card) {
        ctx.startActivity(Intent(ctx, DetailActivity::class.java).putExtra("card", c.json))
    }

    fun play(ctx: Context, id: String, resume: Boolean) {
        ctx.startActivity(Intent(ctx, PlayerActivity::class.java).putExtra("id", id).putExtra("resume", resume))
    }

    fun login(ctx: Context) {
        ctx.startActivity(Intent(ctx, LoginActivity::class.java))
    }

    fun grid(ctx: Context, title: String, paths: List<String>) {
        ctx.startActivity(Intent(ctx, GridActivity::class.java).putExtra("title", title).putStringArrayListExtra("paths", ArrayList(paths)))
    }

    fun share(ctx: Context, c: Card) {
        val text = "Vê \"${c.title}\"${c.year?.let { " ($it)" } ?: ""} no MOVIESFLIX"
        val i = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
        ctx.startActivity(Intent.createChooser(i, "Partilhar"))
    }
}

fun Context.toast(msg: String) = Toast.makeText(this, msg, Toast.LENGTH_LONG).show()
fun Context.dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

fun Activity.fail(e: Throwable, status: TextView? = null) {
    val msg = e.message ?: "Erro"
    if (e is ApiException && (e.code == 401 || e.pending)) {
        toast(msg)
        Nav.login(this)
        return
    }
    if (status != null) {
        status.text = msg
        status.visibility = View.VISIBLE
    } else toast(msg)
}

fun ImageView.poster(id: String?) {
    val url = Api.imageUrl(id)
    if (url != null) Glide.with(this).load(url).centerCrop().into(this)
    else { Glide.with(this).clear(this); setImageDrawable(null) }
}

/** texto do logotipo com gradiente vermelho */
fun TextView.redGradient() {
    post {
        val h = height.toFloat().coerceAtLeast(1f)
        paint.shader = LinearGradient(
            0f, 0f, 0f, h,
            intArrayOf(0xFFFF2A36.toInt(), 0xFFE50914.toInt(), 0xFFA5050E.toInt()),
            floatArrayOf(0f, 0.45f, 1f), Shader.TileMode.CLAMP,
        )
        invalidate()
    }
}

fun genresText(genre: String?, sep: String = "  •  "): String =
    genre?.split(',')?.map { it.trim() }?.filter { it.isNotEmpty() }?.take(4)?.joinToString(sep) ?: ""

fun minutesLeft(pos: Int, dur: Int): String {
    val m = ((dur - pos).coerceAtLeast(0) + 59) / 60
    return if (m >= 60) "Faltam ${m / 60} h ${m % 60} min" else "Faltam $m min"
}
