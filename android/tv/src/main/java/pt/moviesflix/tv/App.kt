package pt.moviesflix.tv

import pt.moviesflix.core.*

import android.app.Activity
import android.app.Application
import android.content.Context
import android.content.Intent
import android.widget.TextView
import android.widget.Toast

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        CrashLog.install(this, "TV ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})")
        Api.init(this)
        // imagens pelo mesmo cliente HTTPS (raízes incluídas + Conscrypt)
        com.bumptech.glide.Glide.get(this).registry.replace(
            com.bumptech.glide.load.model.GlideUrl::class.java,
            java.io.InputStream::class.java,
            com.bumptech.glide.integration.okhttp3.OkHttpUrlLoader.Factory(Api.http),
        )
    }
}

object Nav {
    /** OK num cartão: filmes e séries → página do título (ficha, elenco, Ver); episódio de "Continuar a ver" → player */
    fun open(ctx: Context, c: Card) {
        val id = c.id
        if (c.isEpisode && id != null) play(ctx, id, resume = true) else details(ctx, c)
    }

    /** detalhe do título (manter OK carregado num cartão) */
    fun details(ctx: Context, c: Card) {
        ctx.startActivity(Intent(ctx, DetailActivity::class.java).putExtra("card", c.json))
    }

    fun play(ctx: Context, id: String, resume: Boolean) {
        ctx.startActivity(Intent(ctx, PlayerActivity::class.java).putExtra("id", id).putExtra("resume", resume))
    }

    fun setup(ctx: Context) {
        ctx.startActivity(Intent(ctx, SetupActivity::class.java))
    }
}

fun Context.toast(msg: String) = Toast.makeText(this, msg, Toast.LENGTH_LONG).show()

/** mostra o erro; se a sessão expirou leva para o ecrã de ligação */
fun Activity.fail(e: Throwable, status: TextView? = null) {
    val msg = e.message ?: "Erro"
    if (e is ApiException && (e.code == 401 || e.pending)) {
        toast(msg)
        Nav.setup(this)
        return
    }
    if (status != null) {
        status.text = msg
        status.visibility = android.view.View.VISIBLE
    } else toast(msg)
}
