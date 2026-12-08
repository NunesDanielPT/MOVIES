package pt.moviesflix.tv

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.util.AttributeSet
import android.view.View

/** barra de tempo do player da TV: vermelho até onde está, cinzento claro até onde já carregou, bolinha com o foco */
class TimeBar @JvmOverloads constructor(ctx: Context, attrs: AttributeSet? = null) : View(ctx, attrs) {
    var duration = 0L
        set(v) { field = v; invalidate() }
    var position = 0L
        set(v) { field = v; invalidate() }
    var buffered = 0L
        set(v) { field = v; invalidate() }
    /** posição a escolher com ◀ ▶ (null = sem escolher) */
    var scrub: Long? = null
        set(v) { field = v; invalidate() }

    private val d = resources.displayMetrics.density
    private val track = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0x55FFFFFF }
    private val buf = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0x99FFFFFF.toInt() }
    private val played = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFE50914.toInt() }
    private val knob = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFE50914.toInt() }
    private val knobRing = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFFFFFFF.toInt() }
    private val r = RectF()

    init {
        isFocusable = true
        isClickable = true
    }

    /** x (dentro da barra) da posição [ms] */
    fun xOf(ms: Long): Float {
        val pad = 10 * d
        val w = width - 2 * pad
        val f = if (duration > 0) (ms.toFloat() / duration).coerceIn(0f, 1f) else 0f
        return pad + w * f
    }

    override fun onDraw(c: Canvas) {
        val pad = 10 * d
        val h = (if (isFocused) 8 else 5) * d
        val cy = height / 2f
        val left = pad
        val right = width - pad
        r.set(left, cy - h / 2, right, cy + h / 2)
        c.drawRoundRect(r, h / 2, h / 2, track)
        if (duration > 0) {
            r.set(left, cy - h / 2, xOf(buffered), cy + h / 2)
            c.drawRoundRect(r, h / 2, h / 2, buf)
            val shown = scrub ?: position
            r.set(left, cy - h / 2, xOf(shown), cy + h / 2)
            c.drawRoundRect(r, h / 2, h / 2, played)
            if (isFocused || scrub != null) {
                val x = xOf(shown)
                c.drawCircle(x, cy, 11 * d, knobRing)
                c.drawCircle(x, cy, 8 * d, knob)
            }
        }
    }

    override fun onFocusChanged(gainFocus: Boolean, direction: Int, previouslyFocusedRect: android.graphics.Rect?) {
        super.onFocusChanged(gainFocus, direction, previouslyFocusedRect)
        invalidate()
    }
}
