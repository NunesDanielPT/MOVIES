package pt.moviesflix.app

import android.app.Activity
import android.app.Dialog
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/** menu translúcido centrado (categorias, temporadas), com botão ✕ em baixo */
object GlassMenu {

    fun show(act: Activity, items: List<String>, selected: Int = -1, onPick: (Int) -> Unit) {
        val d = Dialog(act, android.R.style.Theme_Translucent_NoTitleBar)
        val dm = act.resources.displayMetrics

        val root = FrameLayout(act).apply {
            setBackgroundColor(0x99000000.toInt())
            setOnClickListener { d.dismiss() }
        }

        val list = LinearLayout(act).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, act.dp(18), 0, act.dp(18))
        }
        items.forEachIndexed { i, label ->
            list.addView(TextView(act).apply {
                text = label
                textSize = 19f
                setTextColor(if (i == selected) Color.WHITE else 0xD9FFFFFF.toInt())
                typeface = if (i == selected) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
                setPadding(act.dp(52), act.dp(13), act.dp(28), act.dp(13))
                val tv = android.util.TypedValue()
                act.theme.resolveAttribute(android.R.attr.selectableItemBackground, tv, true)
                setBackgroundResource(tv.resourceId)
                setOnClickListener { d.dismiss(); onPick(i) }
            })
        }

        val panelHeight = (act.dp(58) * items.size + act.dp(36)).coerceAtMost((dm.heightPixels * 0.66f).toInt())
        val scroll = ScrollView(act).apply {
            isVerticalScrollBarEnabled = true
            addView(list)
            background = GradientDrawable().apply {
                cornerRadius = act.dp(36).toFloat()
                setColor(0xF0303030.toInt())
                setStroke(act.dp(1), 0x29FFFFFF)
            }
            clipToOutline = true
            elevation = act.dp(20).toFloat()
            isClickable = true
        }
        root.addView(scroll, FrameLayout.LayoutParams(act.dp(300).coerceAtMost(dm.widthPixels - act.dp(48)), panelHeight, Gravity.CENTER).apply {
            bottomMargin = act.dp(40)
        })

        val close = ImageView(act).apply {
            setImageResource(R.drawable.ic_close)
            setColorFilter(Color.BLACK)
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.WHITE) }
            setPadding(act.dp(16), act.dp(16), act.dp(16), act.dp(16))
            elevation = act.dp(8).toFloat()
            contentDescription = "Fechar"
            setOnClickListener { d.dismiss() }
        }
        root.addView(close, FrameLayout.LayoutParams(act.dp(60), act.dp(60), Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL).apply {
            bottomMargin = act.dp(48)
        })

        d.setContentView(root, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        d.window?.apply {
            setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
            setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            if (Build.VERSION.SDK_INT >= 31) {
                addFlags(WindowManager.LayoutParams.FLAG_BLUR_BEHIND)
                attributes = attributes.apply { blurBehindRadius = act.dp(24) }
            }
        }
        root.alpha = 0f
        scroll.scaleX = 0.92f
        scroll.scaleY = 0.92f
        d.setOnShowListener {
            root.animate().alpha(1f).setDuration(160).start()
            scroll.animate().scaleX(1f).scaleY(1f).setDuration(180).start()
        }
        d.show()
        if (selected in items.indices) list.post {
            list.getChildAt(selected)?.let { v -> scroll.scrollTo(0, (v.top - panelHeight / 3).coerceAtLeast(0)) }
        }
        root.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
    }
}
