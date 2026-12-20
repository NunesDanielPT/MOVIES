package pt.moviesflix.core

import android.app.Activity
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.SystemClock
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import org.json.JSONObject

/**
 * "Saltar intro" e "Próximo episódio" (com contagem) por cima do vídeo.
 * As marcas vêm do painel (Biblioteca → série → episódio → Intro e créditos):
 *  - intro_start / intro_end: segundos desde o início
 *  - credits_len: segundos antes do fim (sem marca: últimos 25 s)
 *  - post_credits: há uma cena depois dos créditos → mostra o botão, mas não passa sozinho
 * O comportamento (botão/automático, segundos da contagem) vem de /config → player.
 * Igual para o telemóvel e a TV (na TV os botões recebem o foco do comando).
 */
class SkipOverlay(
    private val act: Activity,
    root: FrameLayout,
    private val tv: Boolean,
    private val onSeek: (Long) -> Unit,
    private val onNext: () -> Unit,
) {
    private var introStart: Double? = null
    private var introEnd: Double? = null
    private var creditsLen: Double? = null
    private var postCredits = false        // cena depois dos créditos: sem contagem
    private var startAt: Double? = null      // início marcado no painel (salta publicidade do início)
    private var startDone = false
    private var hasNext = false

    private var skipMode = "button"   // button | auto | off
    private var countdownSec = 10     // 0 = só o botão

    private var autoSkipped = false
    private var dismissed = false
    private var nextShown = false
    private var countdownEnds = 0L

    private val skipBtn: TextView
    private val nextCard: LinearLayout
    private val nextTitle: TextView
    private val nextBtn: TextView
    private val cancelBtn: TextView

    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), act.resources.displayMetrics).toInt()

    private fun pill(text: String, filled: Boolean): TextView = TextView(act).apply {
        this.text = text
        setTextColor(if (filled) Color.BLACK else Color.WHITE)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, if (tv) 18f else 15f)
        typeface = Typeface.DEFAULT_BOLD
        setPadding(dp(18), dp(11), dp(18), dp(11))
        isFocusable = true
        isClickable = true
        background = stateBg(filled)
    }

    private fun stateBg(filled: Boolean) = android.graphics.drawable.StateListDrawable().apply {
        val focused = GradientDrawable().apply { cornerRadius = dp(6).toFloat(); setColor(Color.WHITE); setStroke(dp(3), Color.parseColor("#E50914")) }
        val normal = GradientDrawable().apply {
            cornerRadius = dp(6).toFloat()
            if (filled) setColor(Color.WHITE) else { setColor(Color.parseColor("#99141414")); setStroke(dp(2), Color.parseColor("#D9FFFFFF")) }
        }
        addState(intArrayOf(android.R.attr.state_focused), focused)
        addState(intArrayOf(android.R.attr.state_pressed), focused)
        addState(intArrayOf(), normal)
    }

    init {
        skipBtn = pill("Saltar intro", false).apply {
            visibility = View.GONE
            setOnClickListener { skip() }
            setOnFocusChangeListener { v, f -> (v as TextView).setTextColor(if (f) Color.BLACK else Color.WHITE) }
        }
        root.addView(skipBtn, FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.END).apply {
            setMargins(0, 0, dp(if (tv) 48 else 20), dp(if (tv) 110 else 96))
        })

        nextTitle = TextView(act).apply {
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, if (tv) 20f else 17f)
            typeface = Typeface.DEFAULT_BOLD
        }
        nextBtn = pill("Próximo episódio", true).apply { setOnClickListener { goNext() } }
        cancelBtn = pill("Cancelar", false).apply {
            setOnClickListener { dismissed = true; hideNext() }
            setOnFocusChangeListener { v, f -> (v as TextView).setTextColor(if (f) Color.BLACK else Color.WHITE) }
        }
        val row = LinearLayout(act).apply {
            orientation = LinearLayout.HORIZONTAL
            addView(nextBtn)
            addView(cancelBtn, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { marginStart = dp(10) })
        }
        nextCard = LinearLayout(act).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(14), dp(18), dp(16))
            background = GradientDrawable().apply { cornerRadius = dp(10).toFloat(); setColor(Color.parseColor("#EB141414")); setStroke(dp(1), Color.parseColor("#33FFFFFF")) }
            visibility = View.GONE
            addView(TextView(act).apply { text = "A seguir"; setTextColor(Color.parseColor("#B3FFFFFF")); setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f) })
            addView(nextTitle, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(10) })
            addView(row)
        }
        root.addView(nextCard, FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.END).apply {
            setMargins(dp(16), 0, dp(if (tv) 48 else 20), dp(if (tv) 110 else 96))
        })
    }

    /** definições do servidor (uma vez) */
    suspend fun loadConfig() {
        try {
            val p = Api.obj("/config").optJSONObject("player") ?: return
            skipMode = p.optString("skipIntro", "button").ifBlank { "button" }
            countdownSec = p.optInt("nextCountdown", 10).coerceIn(0, 60)
        } catch (_: Exception) { }
    }

    private fun dbl(m: JSONObject, k: String): Double? = if (!m.has(k) || m.isNull(k)) null else m.optDouble(k).takeIf { !it.isNaN() }

    /** novo episódio a tocar */
    fun reset(m: JSONObject, next: String?) {
        introStart = dbl(m, "intro_start")
        introEnd = dbl(m, "intro_end")
        creditsLen = dbl(m, "credits_len")
        postCredits = m.optInt("post_credits", 0) == 1
        startAt = dbl(m, "start_at")?.takeIf { it > 0.5 }
        startDone = false
        setNext(next)
        autoSkipped = false
        dismissed = false
        skipBtn.visibility = View.GONE
        hideNext()
    }

    fun setNext(label: String?) {
        hasNext = label != null
        nextTitle.text = label ?: ""
    }

    /** segundos da contagem neste episódio (0 = só o botão) */
    private val countdown: Int get() = if (postCredits) 0 else countdownSec

    /** chamado pelo leitor a cada ~0,5 s */
    fun tick(posMs: Long, durMs: Long) {
        if (durMs <= 0) return
        val t = posMs / 1000.0
        val d = durMs / 1000.0

        // início cortado no painel: na 1.ª vez salta para lá (depois pode-se voltar atrás à vontade)
        val st = startAt
        if (st != null && !startDone) {
            startDone = true
            if (t < st - 1) { onSeek((st * 1000).toLong()); return }
        }

        // intro
        val s = introStart
        val e = introEnd
        val inIntro = s != null && e != null && skipMode != "off" && t >= s && t < e - 0.5
        if (inIntro && skipMode == "auto" && !autoSkipped) { autoSkipped = true; skip(); return }
        if (inIntro && !nextShown) {
            if (skipBtn.visibility != View.VISIBLE) { skipBtn.visibility = View.VISIBLE; if (tv) skipBtn.requestFocus() }
        } else if (skipBtn.visibility == View.VISIBLE) skipBtn.visibility = View.GONE

        // créditos → próximo episódio
        val creditsAt = d - (creditsLen ?: 25.0)
        if (hasNext && !dismissed && !nextShown && t >= creditsAt) showNext()
        if (t < creditsAt - 3) {
            if (nextShown) hideNext()
            dismissed = false
        }
        if (nextShown && countdown > 0) {
            val left = ((countdownEnds - SystemClock.elapsedRealtime() + 999) / 1000).toInt()
            if (left <= 0) { goNext(); return }
            nextBtn.text = "Próximo episódio ($left)"
        }
    }

    /** o vídeo chegou ao fim: devolve true se o overlay já tratou (passa ao seguinte) */
    fun isCountingDown() = nextShown && countdown > 0

    private fun showNext() {
        nextShown = true
        countdownEnds = SystemClock.elapsedRealtime() + countdown * 1000L
        nextBtn.text = if (countdown > 0) "Próximo episódio ($countdown)" else "Próximo episódio"
        nextCard.visibility = View.VISIBLE
        skipBtn.visibility = View.GONE
        if (tv) nextBtn.requestFocus()
    }

    private fun hideNext() {
        nextShown = false
        nextCard.visibility = View.GONE
    }

    private fun skip() {
        introEnd?.let { onSeek((it * 1000).toLong()) }
        skipBtn.visibility = View.GONE
    }

    private fun goNext() {
        hideNext()
        onNext()
    }

    /**
     * TV: teclas do comando quando um dos botões está à vista (com os controlos do leitor escondidos).
     * OK carrega no botão; ◀/▶ alterna entre "Próximo episódio" e "Cancelar".
     */
    fun handleKey(ev: android.view.KeyEvent): Boolean {
        val k = ev.keyCode
        val ok = k == android.view.KeyEvent.KEYCODE_DPAD_CENTER || k == android.view.KeyEvent.KEYCODE_ENTER || k == android.view.KeyEvent.KEYCODE_NUMPAD_ENTER
        val lr = k == android.view.KeyEvent.KEYCODE_DPAD_LEFT || k == android.view.KeyEvent.KEYCODE_DPAD_RIGHT
        val down = ev.action == android.view.KeyEvent.ACTION_DOWN
        if (nextCard.visibility == View.VISIBLE) {
            if (ok) { if (down && ev.repeatCount == 0) (if (cancelBtn.isFocused) cancelBtn else nextBtn).performClick(); return true }
            if (lr) { if (down) (if (nextBtn.isFocused) cancelBtn else nextBtn).requestFocus(); return true }
        } else if (skipBtn.visibility == View.VISIBLE && ok) {
            if (down && ev.repeatCount == 0) skip()
            return true
        }
        return false
    }

    /** na TV: o botão visível fica com o foco (o OK do comando carrega nele) */
    fun focusIfVisible(): Boolean = when {
        nextCard.visibility == View.VISIBLE -> nextBtn.requestFocus()
        skipBtn.visibility == View.VISIBLE -> skipBtn.requestFocus()
        else -> false
    }
}
