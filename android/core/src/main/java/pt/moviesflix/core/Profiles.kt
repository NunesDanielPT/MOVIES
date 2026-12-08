package pt.moviesflix.core

import android.app.Activity
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch
import org.json.JSONObject

/** Perfis "Quem está a ver?" (como no site): cada perfil tem o seu Continuar a ver, lista e sugestões */
object Profiles {
    /** já se escolheu o perfil desde que a app abriu */
    @Volatile var chosen = false

    private val emoji = mapOf(
        "smile" to "😊", "star" to "⭐", "heart" to "❤️", "rocket" to "🚀", "ghost" to "👻", "cat" to "🐱",
        "dog" to "🐶", "gamepad" to "🎮", "music" to "🎵", "flame" to "🔥", "crown" to "👑", "leaf" to "🍃",
    )

    fun symbol(icon: String?, name: String?): String = emoji[icon] ?: (name ?: "?").trim().take(1).uppercase()

    fun color(hex: String?, fallback: Int = 0xFFE50914.toInt()): Int = try { Color.parseColor(hex) } catch (_: Exception) { fallback }

    suspend fun list(): List<JSONObject> = Api.obj("/me/profiles").optJSONArray("profiles")?.objects() ?: emptyList()

    fun choose(p: JSONObject) {
        val main = p.bool("main")
        Api.prefs.profileId = if (main) null else p.s("id")
        Api.prefs.profileName = if (main) null else p.s("name")
        Api.prefs.profileColor = p.s("color")
        Api.prefs.profileIcon = if (main) null else p.s("icon")
        chosen = true
    }

    /**
     * Ao abrir a app: com mais do que um perfil pergunta "Quem está a ver?"; com um só, fica o principal.
     * Devolve true se for preciso mostrar o ecrã de escolha.
     */
    suspend fun needsPicker(): Boolean {
        if (!Api.prefs.loggedIn || chosen) return false
        val ps = try { list() } catch (_: Exception) { return false }
        if (ps.size <= 1) {
            ps.firstOrNull()?.let { choose(it) } ?: run { chosen = true }
            return false
        }
        return true
    }
}

/** Ecrã "Quem está a ver?" — feito em código para servir o telemóvel (toque) e a TV (comando) */
class ProfilePickerActivity : AppCompatActivity() {

    companion object {
        fun intent(act: Activity) = Intent(act, ProfilePickerActivity::class.java)
    }

    private var tv = false
    private lateinit var row: LinearLayout
    private lateinit var status: TextView

    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        tv = packageManager.hasSystemFeature("android.software.leanback") &&
            !packageManager.hasSystemFeature("android.hardware.touchscreen")

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(0xFF141414.toInt())
            setPadding(dp(24), dp(24), dp(24), dp(24))
        }
        root.addView(TextView(this).apply {
            text = "MOVIESFLIX"
            setTextColor(0xFFE50914.toInt())
            typeface = Typeface.DEFAULT_BOLD
            letterSpacing = 0.08f
            setTextSize(TypedValue.COMPLEX_UNIT_SP, if (tv) 22f else 20f)
            gravity = Gravity.CENTER
        })
        root.addView(TextView(this).apply {
            text = "Quem está a ver?"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, if (tv) 40f else 30f)
            gravity = Gravity.CENTER
            setPadding(0, dp(18), 0, dp(if (tv) 36 else 28))
        })
        row = LinearLayout(this).apply {
            orientation = if (tv) LinearLayout.HORIZONTAL else LinearLayout.VERTICAL
            gravity = Gravity.CENTER
        }
        root.addView(row)
        status = TextView(this).apply {
            setTextColor(0xFFB3B3B3.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            gravity = Gravity.CENTER
            setPadding(0, dp(24), 0, 0)
            text = "A carregar perfis…"
        }
        root.addView(status)

        setContentView(ScrollView(this).apply {
            isFillViewport = true
            setBackgroundColor(0xFF141414.toInt())
            addView(root, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        })

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                // sem escolher: continua com o perfil que já estava
                Profiles.chosen = true
                setResult(RESULT_CANCELED)
                finish()
            }
        })

        lifecycleScope.launch {
            try {
                show(Profiles.list())
            } catch (e: Exception) {
                status.text = e.message ?: "Não foi possível carregar os perfis"
            }
        }
    }

    private fun show(list: List<JSONObject>) {
        status.text = "Muda de perfil quando quiseres nas definições. Os perfis criam-se no site."
        row.removeAllViews()
        val current = Api.prefs.profileId
        var focusTarget: View? = null
        // telemóvel: linhas de 2; TV: tudo numa linha
        val perRow = if (tv) list.size else 2
        var line: LinearLayout? = null
        list.forEachIndexed { i, p ->
            if (i % perRow == 0) {
                line = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER }
                row.addView(line)
            }
            val tile = tile(p)
            line!!.addView(tile)
            val isCurrent = (current == null && p.bool("main")) || (current != null && current == p.s("id"))
            if (isCurrent || focusTarget == null) focusTarget = tile
        }
        focusTarget?.requestFocus()
    }

    private fun tile(p: JSONObject): View {
        val size = dp(if (tv) 132 else 120)
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(14), dp(10), dp(14), dp(10))
            isFocusable = true
            isClickable = true
        }
        val avatar = TextView(this).apply {
            text = Profiles.symbol(p.s("icon"), p.s("name"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, if (tv) 56f else 50f)
            setTextColor(Color.WHITE)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            val col = Profiles.color(p.s("color"))
            val r = dp(10).toFloat()
            background = StateListDrawable().apply {
                addState(intArrayOf(android.R.attr.state_focused), GradientDrawable().apply { cornerRadius = r; setColor(col); setStroke(dp(4), Color.WHITE) })
                addState(intArrayOf(android.R.attr.state_pressed), GradientDrawable().apply { cornerRadius = r; setColor(col); setStroke(dp(4), Color.WHITE) })
                addState(intArrayOf(), GradientDrawable().apply { cornerRadius = r; setColor(col) })
            }
            duplicateParentStateEnabled()
        }
        box.addView(avatar, LinearLayout.LayoutParams(size, size))
        box.addView(TextView(this).apply {
            text = (p.s("name") ?: "") + if (p.bool("kids")) "  · Crianças" else ""
            setTextSize(TypedValue.COMPLEX_UNIT_SP, if (tv) 18f else 16f)
            setTextColor(ColorStateList(arrayOf(intArrayOf(android.R.attr.state_focused), intArrayOf()), intArrayOf(Color.WHITE, 0xFFB3B3B3.toInt())))
            gravity = Gravity.CENTER
            maxLines = 1
            setPadding(0, dp(10), 0, 0)
            isDuplicateParentStateEnabled = true
        }, LinearLayout.LayoutParams(size + dp(20), ViewGroup.LayoutParams.WRAP_CONTENT))
        box.setOnFocusChangeListener { v, f -> v.animate().scaleX(if (f) 1.08f else 1f).scaleY(if (f) 1.08f else 1f).setDuration(140).start() }
        box.setOnClickListener {
            Profiles.choose(p)
            setResult(RESULT_OK)
            finish()
        }
        return box
    }

    private fun TextView.duplicateParentStateEnabled() { isDuplicateParentStateEnabled = true }
}
