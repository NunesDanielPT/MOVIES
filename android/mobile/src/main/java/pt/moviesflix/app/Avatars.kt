package pt.moviesflix.app

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.net.Uri
import android.os.Build
import android.util.Base64
import java.io.ByteArrayOutputStream

/** fotografia de perfil: corta ao centro num quadrado de 256 px e devolve "data:image/jpeg;base64,…" */
object Avatars {
    fun squareJpeg(ctx: Context, uri: Uri, size: Int = 256): String {
        val src: Bitmap = if (Build.VERSION.SDK_INT >= 28) {
            // o ImageDecoder já roda conforme o EXIF (fotos tiradas ao alto)
            ImageDecoder.decodeBitmap(ImageDecoder.createSource(ctx.contentResolver, uri)) { d, info, _ ->
                val s = info.size
                val side = minOf(s.width, s.height)
                if (side > size * 4) d.setTargetSampleSize(side / (size * 2))
                d.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            }
        } else {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            ctx.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
            val side = minOf(bounds.outWidth, bounds.outHeight).coerceAtLeast(1)
            var sample = 1
            while (side / (sample * 2) >= size * 2) sample *= 2
            ctx.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample }) }
                ?: throw IllegalStateException("Não foi possível ler essa imagem")
        }
        val side = minOf(src.width, src.height)
        val crop = Bitmap.createBitmap(src, (src.width - side) / 2, (src.height - side) / 2, side, side)
        val out = Bitmap.createScaledBitmap(crop, size, size, true)
        val bytes = ByteArrayOutputStream().also { out.compress(Bitmap.CompressFormat.JPEG, 86, it) }.toByteArray()
        return "data:image/jpeg;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP)
    }
}
