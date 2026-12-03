package pt.moviesflix.app

import android.graphics.Color
import android.view.View
import android.widget.ImageView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import com.google.android.material.bottomsheet.BottomSheetDialog
import kotlinx.coroutines.launch
import pt.moviesflix.core.*

/** painel que sobe de baixo ao tocar numa capa: resumo + Ver / Lista / Partilhar / Detalhes */
object Preview {

    fun show(act: AppCompatActivity, c: Card) {
        val d = BottomSheetDialog(act)
        val v = act.layoutInflater.inflate(R.layout.sheet_preview, null)
        v.findViewById<View>(R.id.pvPosterBox).clipToOutline = true
        v.findViewById<ImageView>(R.id.pvPoster).poster(c.imageId)
        v.findViewById<TextView>(R.id.pvTitle).text = c.title
        v.findViewById<TextView>(R.id.pvMeta).text = c.meta()
        v.findViewById<TextView>(R.id.pvPlot).text = c.plot ?: genresText(c.genre)
        v.findViewById<TextView>(R.id.pvDetailsLabel).text = if (c.isSeries) "Episódios e mais informações" else "Detalhes e mais"

        val listIcon = v.findViewById<ImageView>(R.id.pvListIcon)
        listIcon.setImageResource(if (c.key in Store.listKeys) R.drawable.ic_check else R.drawable.ic_add)

        v.findViewById<View>(R.id.pvClose).setOnClickListener { d.dismiss() }
        v.findViewById<View>(R.id.pvPlay).setOnClickListener { d.dismiss(); play(act, c) }
        v.findViewById<View>(R.id.pvList).setOnClickListener {
            act.lifecycleScope.launch {
                try {
                    val inList = Store.toggle(c.key)
                    listIcon.setImageResource(if (inList) R.drawable.ic_check else R.drawable.ic_add)
                } catch (e: Exception) { act.fail(e) }
            }
        }
        v.findViewById<View>(R.id.pvShare).setOnClickListener { Nav.share(act, c) }
        v.findViewById<View>(R.id.pvDetails).setOnClickListener { d.dismiss(); Nav.detail(act, c) }

        d.setContentView(v)
        d.setOnShowListener {
            d.findViewById<View>(com.google.android.material.R.id.design_bottom_sheet)?.setBackgroundColor(Color.TRANSPARENT)
        }
        d.show()
    }

    /** "Ver": filmes retomam onde ficaram; séries vão para o episódio certo */
    fun play(act: AppCompatActivity, c: Card) {
        if (!c.isSeries) {
            c.id?.let { Nav.play(act, it, resume = true) }
            return
        }
        act.lifecycleScope.launch {
            try {
                val s = Resume.series(c.seriesKey ?: c.title)
                val id = s.targetId ?: return@launch act.toast("Esta série ainda não tem episódios")
                Nav.play(act, id, s.resume)
            } catch (e: Exception) { act.fail(e) }
        }
    }
}
