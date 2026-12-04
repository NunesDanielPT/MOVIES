package pt.moviesflix.core

import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.annotation.OptIn
import androidx.appcompat.app.AppCompatActivity
import androidx.media3.common.text.Cue
import androidx.media3.common.util.UnstableApi
import androidx.media3.ui.SubtitleView

/**
 * "Aspeto das legendas": tamanho, cor, fundo, contorno, tipo de letra e posição,
 * com pré-visualização ao vivo. Feito em código para servir o telemóvel (toque) e a TV (comando).
 */
@OptIn(UnstableApi::class)
class SubtitleSettingsActivity : AppCompatActivity() {

    companion object {
        fun open(ctx: Context) = ctx.startActivity(Intent(ctx, SubtitleSettingsActivity::class.java))
    }

    private lateinit var preview: SubtitleView
    private val rows = mutableListOf<Pair<String, LinearLayout>>()
    private var tv = false

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        tv = packageManager.hasSystemFeature("android.software.leanback") &&
            !packageManager.hasSystemFeature("android.hardware.touchscreen")
        val pad = if (tv) dp(40) else dp(16)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(0xFF141414.toInt())
        }

        // cabeçalho
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(pad - dp(8), dp(if (tv) 20 else 8), pad, dp(8))
        }
        header.addView(chip("←", selectedLook = false) { finish() }.apply { textSize = 18f })
        header.addView(TextView(this).apply {
            text = "Aspeto das legendas"
            textSize = if (tv) 22f else 20f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            setPadding(dp(10), 0, 0, 0)
        })
        root.addView(header)

        // pré-visualização
        val dm = resources.displayMetrics
        val previewH = minOf(((dm.widthPixels - 2 * pad) * 9f / 16f).toInt(), (dm.heightPixels * if (tv) 0.36f else 0.30f).toInt())
        val box = FrameLayout(this).apply {
            background = GradientDrawable(
                GradientDrawable.Orientation.TL_BR,
                intArrayOf(0xFF1F3347.toInt(), 0xFF4A3B2C.toInt(), 0xFF7A5C3A.toInt()),
            ).apply { cornerRadius = dp(10).toFloat() }
            clipToOutline = true
        }
        box.addView(TextView(this).apply {
            text = "PRÉ-VISUALIZAÇÃO"
            textSize = 11f
            letterSpacing = 0.2f
            setTextColor(0x99FFFFFF.toInt())
            setPadding(dp(12), dp(10), 0, 0)
        })
        preview = SubtitleView(this)
        box.addView(preview, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        val previewWidth = if (tv) (previewH * 16f / 9f).toInt() else ViewGroup.LayoutParams.MATCH_PARENT
        root.addView(box, LinearLayout.LayoutParams(previewWidth, previewH).apply {
            setMargins(pad, dp(4), pad, dp(8))
            gravity = Gravity.CENTER_HORIZONTAL
        })
        preview.setCues(listOf(Cue.Builder().setText("Assim vão ficar as legendas.\nEscolhe o estilo de que gostas mais.").build()))

        // opções
        val list = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, 0, pad, dp(32))
        }
        val scroll = ScrollView(this).apply { addView(list); isFillViewport = true }
        root.addView(scroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))

        addToggle(list)
        addRow(list, "Tamanho", "size", SubStyle.sizes)
        addRow(list, "Cor do texto", "color", SubStyle.colors, swatch = true)
        addRow(list, "Fundo", "bg", SubStyle.backgrounds)
        addRow(list, "Contorno do texto", "edge", SubStyle.edges)
        addRow(list, "Tipo de letra", "font", SubStyle.fonts)
        addRow(list, "Espessura", "weight", SubStyle.weights)
        addRow(list, "Posição", "pos", SubStyle.positions)

        list.addView(chip("↺  Repor predefinição", selectedLook = false) {
            SubStyle.reset(this)
            refreshAll()
        }.apply { (layoutParams as? ViewGroup.MarginLayoutParams)?.topMargin = dp(20) }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(22) })

        setContentView(root)
        refreshAll()
        if (tv) list.post { rows.firstOrNull()?.second?.let { r -> (0 until r.childCount).map { r.getChildAt(it) }.firstOrNull { it.isSelected }?.requestFocus() } }
    }

    /* ---------------- linhas de opções ---------------- */

    private fun label(text: String) = TextView(this).apply {
        this.text = text
        textSize = 15f
        setTypeface(typeface, Typeface.BOLD)
        setTextColor(0xFFB3B3B3.toInt())
        setPadding(0, dp(18), 0, dp(8))
    }

    private fun rowContainer(parent: LinearLayout): LinearLayout {
        val h = HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false; clipToPadding = false }
        val r = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(0, dp(2), dp(8), dp(2)) }
        h.addView(r)
        parent.addView(h)
        return r
    }

    private fun addToggle(parent: LinearLayout) {
        parent.addView(label("Legendas"))
        val r = rowContainer(parent)
        listOf("Ligadas" to true, "Desligadas" to false).forEach { (t, on) ->
            r.addView(chip(t) { SubStyle.setEnabled(this, on); refreshAll() }.apply { tag = on })
        }
        rows += "on" to r
    }

    private fun addRow(parent: LinearLayout, title: String, key: String, opts: List<SubStyle.Opt>, swatch: Boolean = false) {
        parent.addView(label(title))
        val r = rowContainer(parent)
        opts.forEach { o ->
            r.addView(chip(o.label) { SubStyle.set(this, key, o.value); refreshAll() }.apply {
                tag = o.value
                if (swatch) {
                    val dot = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(o.value); setStroke(dp(1), 0x66FFFFFF); setSize(dp(14), dp(14)) }
                    setCompoundDrawablesRelativeWithIntrinsicBounds(dot, null, null, null)
                    compoundDrawablePadding = dp(8)
                }
            })
        }
        rows += key to r
    }

    private fun refreshAll() {
        rows.forEach { (key, r) ->
            for (i in 0 until r.childCount) {
                val v = r.getChildAt(i)
                v.isSelected = if (key == "on") v.tag == SubStyle.enabled(this) else v.tag == SubStyle.value(this, key)
            }
        }
        SubStyle.apply(preview, this)
        preview.alpha = if (SubStyle.enabled(this)) 1f else 0.25f
    }

    /** botão em forma de pílula: vermelho quando escolhido, branco com o foco do comando */
    private fun chip(text: String, selectedLook: Boolean = true, onClick: () -> Unit): TextView = TextView(this).apply {
        this.text = text
        textSize = 14f
        setTypeface(typeface, Typeface.BOLD)
        gravity = Gravity.CENTER
        minHeight = dp(40)
        setPadding(dp(16), dp(8), dp(16), dp(8))
        isFocusable = true
        isClickable = true
        val r = dp(20).toFloat()
        background = StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_focused), GradientDrawable().apply { cornerRadius = r; setColor(Color.WHITE) })
            addState(intArrayOf(android.R.attr.state_pressed), GradientDrawable().apply { cornerRadius = r; setColor(0x59FFFFFF) })
            if (selectedLook) addState(intArrayOf(android.R.attr.state_selected), GradientDrawable().apply { cornerRadius = r; setColor(0xFFE50914.toInt()) })
            addState(intArrayOf(), GradientDrawable().apply { cornerRadius = r; setColor(0x26FFFFFF); setStroke(dp(1), 0x33FFFFFF) })
        }
        setTextColor(
            ColorStateList(
                arrayOf(intArrayOf(android.R.attr.state_focused), intArrayOf()),
                intArrayOf(Color.BLACK, Color.WHITE),
            )
        )
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginEnd = dp(10) }
        setOnClickListener { onClick() }
        visibility = View.VISIBLE
    }
}
