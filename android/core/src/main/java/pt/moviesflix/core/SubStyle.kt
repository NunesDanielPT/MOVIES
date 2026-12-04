package pt.moviesflix.core

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.ui.CaptionStyleCompat
import androidx.media3.ui.SubtitleView

/** Aspeto das legendas escolhido por cada pessoa (guardado no aparelho) */
object SubStyle {
    class Opt(val label: String, val value: Int)

    val sizes = listOf(Opt("Pequeno", 75), Opt("Médio", 100), Opt("Grande", 130), Opt("Muito grande", 165))
    val colors = listOf(
        Opt("Branco", Color.WHITE), Opt("Amarelo", 0xFFFFE135.toInt()), Opt("Ciano", 0xFF4DD8FF.toInt()),
        Opt("Verde", 0xFF6BE37C.toInt()), Opt("Cinzento", 0xFFBDBDBD.toInt()), Opt("Rosa", 0xFFFF7EB6.toInt()),
    )
    val backgrounds = listOf(Opt("Nenhum", 0), Opt("Sombreado", 1), Opt("Preto", 2), Opt("Caixa clara", 3))
    val edges = listOf(
        Opt("Contorno", CaptionStyleCompat.EDGE_TYPE_OUTLINE), Opt("Sombra", CaptionStyleCompat.EDGE_TYPE_DROP_SHADOW),
        Opt("Relevo", CaptionStyleCompat.EDGE_TYPE_RAISED), Opt("Rebaixado", CaptionStyleCompat.EDGE_TYPE_DEPRESSED),
        Opt("Nenhum", CaptionStyleCompat.EDGE_TYPE_NONE),
    )
    val fonts = listOf(Opt("Padrão", 0), Opt("Sans-serif", 1), Opt("Serif", 2), Opt("Mono", 3), Opt("Condensada", 4), Opt("Manuscrita", 5))
    val weights = listOf(Opt("Normal", 0), Opt("Negrito", 1))
    val positions = listOf(Opt("Em baixo", 6), Opt("Um pouco acima", 14), Opt("Bem acima", 24))

    private fun sp(ctx: Context) = ctx.getSharedPreferences("moviesflix", Context.MODE_PRIVATE)

    fun get(ctx: Context, key: String, def: Int) = sp(ctx).getInt("sub_$key", def)
    fun set(ctx: Context, key: String, v: Int) = sp(ctx).edit().putInt("sub_$key", v).apply()
    fun reset(ctx: Context) = sp(ctx).edit().apply { listOf("size", "color", "bg", "edge", "font", "weight", "pos").forEach { remove("sub_$it") } }.apply()

    /** legendas ligadas por defeito */
    fun enabled(ctx: Context) = sp(ctx).getBoolean("sub_on", true)
    fun setEnabled(ctx: Context, on: Boolean) = sp(ctx).edit().putBoolean("sub_on", on).apply()

    val defaults = mapOf("size" to 100, "color" to Color.WHITE, "bg" to 1, "edge" to CaptionStyleCompat.EDGE_TYPE_OUTLINE, "font" to 0, "weight" to 1, "pos" to 6)
    fun value(ctx: Context, key: String) = get(ctx, key, defaults.getValue(key))

    private fun typeface(font: Int, bold: Boolean): Typeface {
        val family = when (font) {
            1 -> "sans-serif"
            2 -> "serif"
            3 -> "monospace"
            4 -> "sans-serif-condensed"
            5 -> "casual"
            else -> null
        }
        val style = if (bold) Typeface.BOLD else Typeface.NORMAL
        return if (family == null) Typeface.defaultFromStyle(style) else Typeface.create(family, style)
    }

    /** aplica o estilo guardado a uma SubtitleView (player ou pré-visualização) */
    @OptIn(UnstableApi::class)
    fun apply(view: SubtitleView?, ctx: Context) {
        view ?: return
        val color = value(ctx, "color")
        val (bg, window) = when (value(ctx, "bg")) {
            1 -> 0x99000000.toInt() to Color.TRANSPARENT
            2 -> Color.BLACK to Color.TRANSPARENT
            3 -> 0xCCFFFFFF.toInt() to Color.TRANSPARENT
            else -> Color.TRANSPARENT to Color.TRANSPARENT
        }
        // texto escuro na caixa clara
        val fg = if (value(ctx, "bg") == 3 && color == Color.WHITE) Color.BLACK else color
        val style = CaptionStyleCompat(fg, bg, window, value(ctx, "edge"), Color.BLACK, typeface(value(ctx, "font"), value(ctx, "weight") == 1))
        view.setApplyEmbeddedStyles(false)
        view.setApplyEmbeddedFontSizes(false)
        view.setStyle(style)
        view.setFractionalTextSize(SubtitleView.DEFAULT_TEXT_SIZE_FRACTION * value(ctx, "size") / 100f)
        view.setBottomPaddingFraction(value(ctx, "pos") / 100f)
    }
}
