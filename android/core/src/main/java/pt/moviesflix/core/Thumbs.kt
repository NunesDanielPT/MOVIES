package pt.moviesflix.core

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import okhttp3.Request
import org.json.JSONObject

/**
 * Miniaturas da barra de tempo (igual ao leitor do site): o servidor gera uma "sprite" JPEG com até
 * 200 imagens de 160×90 em grelha. Aqui descarrega-se uma vez e recorta-se a imagem de cada momento.
 */
class Thumbs private constructor(
    private val sprite: Bitmap,
    private val interval: Double,
    private val count: Int,
    private val cols: Int,
    private val w: Int,
    private val h: Int,
) {
    private val cache = HashMap<Int, Bitmap>()

    /** imagem do momento [ms] (null fora do vídeo) */
    fun at(ms: Long): Bitmap? {
        if (ms < 0) return null
        val i = (ms / 1000.0 / interval).toInt().coerceIn(0, count - 1)
        return cache.getOrPut(i) {
            val x = (i % cols) * w
            val y = (i / cols) * h
            if (x + w > sprite.width || y + h > sprite.height) return null
            Bitmap.createBitmap(sprite, x, y, w, h)
        }
    }

    companion object {
        /** pede as miniaturas; se ainda estiverem a ser geradas, volta a perguntar algumas vezes */
        suspend fun load(id: String, q: String?): Thumbs? = withContext(Dispatchers.IO) {
            repeat(6) { attempt ->
                val info = try { Api.call("/media/${Api.enc(id)}/thumbs") as? JSONObject } catch (_: Exception) { null } ?: return@withContext null
                if (info.bool("off") || info.bool("failed")) return@withContext null
                if (info.bool("ready")) {
                    return@withContext try {
                        val req = Request.Builder().url(Api.thumbsUrl(id, q)).apply {
                            Api.prefs.token?.let { header("Authorization", "Bearer $it") }
                            header("X-Device-Id", Api.prefs.deviceId)
                        }.build()
                        Api.http.newCall(req).execute().use { res ->
                            if (!res.isSuccessful) return@use null
                            val bytes = res.body?.bytes() ?: return@use null
                            val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return@use null
                            Thumbs(
                                bmp,
                                info.optDouble("interval", 10.0).coerceAtLeast(1.0),
                                info.n("count").coerceAtLeast(1),
                                info.n("cols").coerceAtLeast(1),
                                info.n("w").takeIf { it > 0 } ?: 160,
                                info.n("h").takeIf { it > 0 } ?: 90,
                            )
                        }
                    } catch (_: Exception) { null }
                }
                delay(if (attempt < 2) 4_000L else 10_000L) // a gerar no servidor
            }
            null
        }
    }
}
