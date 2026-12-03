package pt.moviesflix.app

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.graphics.Paint
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
import android.widget.ProgressBar
import android.widget.TextView
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.bumptech.glide.Glide
import com.bumptech.glide.request.target.BitmapImageViewTarget
import org.json.JSONObject
import pt.moviesflix.core.*

private fun inflate(parent: ViewGroup, layout: Int): View =
    LayoutInflater.from(parent.context).inflate(layout, parent, false)

/* ---------------- capas (linhas horizontais ou grelha) ---------------- */

class PosterAdapter(
    private val onClick: (Card) -> Unit,
    private val columns: Int = 0,
) : RecyclerView.Adapter<PosterAdapter.VH>() {

    var items: List<Card> = emptyList()
        @SuppressLint("NotifyDataSetChanged")
        set(v) { field = v; notifyDataSetChanged() }

    class VH(v: View) : RecyclerView.ViewHolder(v) {
        val poster: ImageView = v.findViewById(R.id.poster)
        val title: TextView = v.findViewById(R.id.fallbackTitle)
        val badge: TextView = v.findViewById(R.id.badge)
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
        val v = inflate(parent, R.layout.item_poster)
        v.clipToOutline = true
        if (columns > 0) {
            // grelha: largura repartida pelas colunas, proporção de cartaz
            val ctx = parent.context
            val w = (parent.measuredWidth.takeIf { it > 0 } ?: ctx.resources.displayMetrics.widthPixels) - parent.paddingLeft - parent.paddingRight
            val cell = w / columns - ctx.dp(8)
            v.layoutParams = (v.layoutParams as ViewGroup.MarginLayoutParams).apply { width = cell; height = (cell * 1.45f).toInt() }
        }
        return VH(v)
    }

    override fun getItemCount() = items.size

    override fun onBindViewHolder(h: VH, position: Int) {
        val c = items[position]
        h.title.text = c.title
        h.poster.poster(c.imageId)
        h.badge.visibility = if (c.isSeries) View.VISIBLE else View.GONE
        h.itemView.setOnClickListener { onClick(c) }
    }
}

/* ---------------- continuar a ver ---------------- */

class ContinueAdapter(
    private val onPlay: (Card) -> Unit,
    private val onInfo: (Card) -> Unit,
    private val onMore: (Card, View) -> Unit,
) : RecyclerView.Adapter<ContinueAdapter.VH>() {

    var items: List<Card> = emptyList()
        @SuppressLint("NotifyDataSetChanged")
        set(v) { field = v; notifyDataSetChanged() }

    class VH(v: View) : RecyclerView.ViewHolder(v) {
        val box: View = v.findViewById(R.id.cPosterBox)
        val poster: ImageView = v.findViewById(R.id.poster)
        val title: TextView = v.findViewById(R.id.fallbackTitle)
        val label: TextView = v.findViewById(R.id.cLabel)
        val progress: ProgressBar = v.findViewById(R.id.cProgress)
        val info: View = v.findViewById(R.id.cInfo)
        val more: View = v.findViewById(R.id.cMore)
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
        val v = inflate(parent, R.layout.item_continue)
        v.clipToOutline = true
        return VH(v).also { it.box.clipToOutline = true }
    }

    override fun getItemCount() = items.size

    override fun onBindViewHolder(h: VH, position: Int) {
        val c = items[position]
        h.title.text = c.title
        h.poster.poster(c.imageId)
        h.label.text = if (c.isEpisode) "T${c.season}:E${c.episode}" else ""
        h.label.visibility = if (c.isEpisode) View.VISIBLE else View.INVISIBLE
        h.progress.progress = if (c.duration > 0) (c.position * 100 / c.duration).coerceIn(3, 100) else 3
        h.box.setOnClickListener { onPlay(c) }
        h.info.setOnClickListener { onInfo(c) }
        h.more.setOnClickListener { onMore(c, it) }
    }
}

/* ---------------- Top 10 ---------------- */

class Top10Adapter(private val onClick: (Card) -> Unit) : RecyclerView.Adapter<Top10Adapter.VH>() {
    var items: List<Card> = emptyList()
        @SuppressLint("NotifyDataSetChanged")
        set(v) { field = v.take(10); notifyDataSetChanged() }

    class VH(v: View) : RecyclerView.ViewHolder(v) {
        val fill: TextView = v.findViewById(R.id.numFill)
        val stroke: TextView = v.findViewById(R.id.numStroke)
        val box: View = v.findViewById(R.id.tPosterBox)
        val poster: ImageView = v.findViewById(R.id.poster)
        val title: TextView = v.findViewById(R.id.fallbackTitle)
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
        val h = VH(inflate(parent, R.layout.item_top10))
        h.box.clipToOutline = true
        h.stroke.paint.style = Paint.Style.STROKE
        h.stroke.paint.strokeWidth = parent.context.dp(2).toFloat()
        return h
    }

    override fun getItemCount() = items.size

    override fun onBindViewHolder(h: VH, position: Int) {
        val c = items[position]
        val n = (position + 1).toString()
        h.fill.text = n
        h.stroke.text = n
        h.itemView.layoutParams = h.itemView.layoutParams.apply {
            width = h.itemView.context.dp(if (position + 1 >= 10) 190 else 156)
        }
        h.title.text = c.title
        h.poster.poster(c.imageId)
        h.box.setOnClickListener { onClick(c) }
    }
}

/* ---------------- página inicial ---------------- */

sealed class HomeItem {
    data class Hero(val card: Card) : HomeItem()
    data class RowItem(val row: Row, val type: Int) : HomeItem()

    companion object {
        const val NORMAL = 0
        const val CONTINUE = 1
        const val TOP10 = 2
    }
}

class HomeAdapter(
    private val onOpen: (Card) -> Unit,
    private val onPlay: (Card) -> Unit,
    private val onHeroList: (Card, TextView) -> Unit,
    private val onContinueMore: (Card, View) -> Unit,
    private val onHeroBitmap: (Bitmap) -> Unit,
) : RecyclerView.Adapter<RecyclerView.ViewHolder>() {

    var items: List<HomeItem> = emptyList()
        @SuppressLint("NotifyDataSetChanged")
        set(v) { field = v; notifyDataSetChanged() }

    private val pool = RecyclerView.RecycledViewPool()

    class HeroVH(v: View) : RecyclerView.ViewHolder(v) {
        val card: View = v.findViewById(R.id.heroCard)
        val img: ImageView = v.findViewById(R.id.heroImg)
        val title: TextView = v.findViewById(R.id.heroTitle)
        val genres: TextView = v.findViewById(R.id.heroGenres)
        val play: TextView = v.findViewById(R.id.heroPlay)
        val list: TextView = v.findViewById(R.id.heroList)
    }

    inner class RowVH(v: View, type: Int) : RecyclerView.ViewHolder(v) {
        val title: TextView = v.findViewById(R.id.rowTitle)
        val list: RecyclerView = v.findViewById(R.id.rowList)
        val posters = PosterAdapter(onOpen)
        val cont = ContinueAdapter(onPlay, onOpen, onContinueMore)
        val top = Top10Adapter(onOpen)

        init {
            list.layoutManager = LinearLayoutManager(v.context, RecyclerView.HORIZONTAL, false)
            list.setRecycledViewPool(pool)
            list.itemAnimator = null
            list.adapter = when (type) {
                HomeItem.CONTINUE -> cont
                HomeItem.TOP10 -> top
                else -> posters
            }
        }
    }

    override fun getItemViewType(position: Int) = when (val it = items[position]) {
        is HomeItem.Hero -> 100
        is HomeItem.RowItem -> it.type
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): RecyclerView.ViewHolder =
        if (viewType == 100) HeroVH(inflate(parent, R.layout.item_hero)).also { it.card.clipToOutline = true }
        else RowVH(inflate(parent, R.layout.item_row), viewType)

    override fun getItemCount() = items.size

    override fun onBindViewHolder(holder: RecyclerView.ViewHolder, position: Int) {
        when (val item = items[position]) {
            is HomeItem.Hero -> bindHero(holder as HeroVH, item.card)
            is HomeItem.RowItem -> {
                val h = holder as RowVH
                h.title.text = item.row.title
                when (item.type) {
                    HomeItem.CONTINUE -> h.cont.items = item.row.items
                    HomeItem.TOP10 -> h.top.items = item.row.items
                    else -> h.posters.items = item.row.items
                }
            }
        }
    }

    private fun bindHero(h: HeroVH, c: Card) {
        val ctx = h.itemView.context
        val w = ctx.resources.displayMetrics.widthPixels - ctx.dp(32)
        h.card.layoutParams = h.card.layoutParams.apply { height = (w * 1.4f).toInt() }
        h.title.text = c.title
        h.genres.text = genresText(c.genre).ifEmpty { c.meta() }
        val url = Api.imageUrl(c.imageId)
        if (url != null) {
            Glide.with(h.img).asBitmap().load(url).centerCrop().into(object : BitmapImageViewTarget(h.img) {
                override fun setResource(resource: Bitmap?) {
                    super.setResource(resource)
                    if (resource != null) onHeroBitmap(resource)
                }
            })
        } else h.img.setImageDrawable(null)
        updateListButton(h.list, c.key in Store.listKeys)
        h.card.setOnClickListener { onOpen(c) }
        h.play.setOnClickListener { onPlay(c) }
        h.list.setOnClickListener { onHeroList(c, h.list) }
    }

    companion object {
        fun updateListButton(b: TextView, inList: Boolean) {
            b.text = if (inList) "✓  A minha lista" else "+  A minha lista"
        }
    }
}

/* ---------------- Novidades ---------------- */

class NewsAdapter(
    private val onOpen: (Card) -> Unit,
    private val onToggle: (Card, ImageView) -> Unit,
) : RecyclerView.Adapter<NewsAdapter.VH>() {

    var items: List<Card> = emptyList()
        @SuppressLint("NotifyDataSetChanged")
        set(v) { field = v; notifyDataSetChanged() }

    private val months = listOf("JAN", "FEV", "MAR", "ABR", "MAI", "JUN", "JUL", "AGO", "SET", "OUT", "NOV", "DEZ")

    class VH(v: View) : RecyclerView.ViewHolder(v) {
        val month: TextView = v.findViewById(R.id.nMonth)
        val day: TextView = v.findViewById(R.id.nDay)
        val box: View = v.findViewById(R.id.nImageBox)
        val image: ImageView = v.findViewById(R.id.nImage)
        val title: TextView = v.findViewById(R.id.nTitle)
        val meta: TextView = v.findViewById(R.id.nMeta)
        val plot: TextView = v.findViewById(R.id.nPlot)
        val genres: TextView = v.findViewById(R.id.nGenres)
        val list: View = v.findViewById(R.id.nList)
        val listIcon: ImageView = v.findViewById(R.id.nListIcon)
        val info: View = v.findViewById(R.id.nInfo)
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
        val h = VH(inflate(parent, R.layout.item_news))
        h.box.clipToOutline = true
        return h
    }

    override fun getItemCount() = items.size

    override fun onBindViewHolder(h: VH, position: Int) {
        val c = items[position]
        val added = JSONObject(c.json).s("added")
        // "2026-12-03T10:00:00.000Z" → DEZ / 03
        val m = added?.let { Regex("^(\\d{4})-(\\d{2})-(\\d{2})").find(it) }
        h.month.text = m?.let { months.getOrNull(it.groupValues[2].toInt() - 1) } ?: ""
        h.day.text = m?.groupValues?.get(3) ?: ""
        h.image.poster(c.imageId)
        h.title.text = c.title
        h.meta.text = c.meta()
        h.plot.text = c.plot ?: ""
        h.plot.visibility = if (c.plot.isNullOrBlank()) View.GONE else View.VISIBLE
        h.genres.text = genresText(c.genre)
        h.listIcon.setImageResource(if (c.key in Store.listKeys) R.drawable.ic_check else R.drawable.ic_add)
        h.box.setOnClickListener { onOpen(c) }
        h.info.setOnClickListener { onOpen(c) }
        h.list.setOnClickListener { onToggle(c, h.listIcon) }
    }
}

/* ---------------- recomendados na pesquisa ---------------- */

class SearchRowAdapter(
    private val onOpen: (Card) -> Unit,
    private val onPlay: (Card) -> Unit,
) : RecyclerView.Adapter<SearchRowAdapter.VH>() {

    var items: List<Card> = emptyList()
        @SuppressLint("NotifyDataSetChanged")
        set(v) { field = v; notifyDataSetChanged() }

    class VH(v: View) : RecyclerView.ViewHolder(v) {
        val image: ImageView = v.findViewById(R.id.sImage)
        val title: TextView = v.findViewById(R.id.sTitle)
        val play: View = v.findViewById(R.id.sPlay)
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int) = VH(inflate(parent, R.layout.item_search_row))
    override fun getItemCount() = items.size

    override fun onBindViewHolder(h: VH, position: Int) {
        val c = items[position]
        h.image.poster(c.imageId)
        h.title.text = c.title
        h.itemView.setOnClickListener { onOpen(c) }
        h.play.setOnClickListener { onPlay(c) }
    }
}

/* ---------------- episódios ---------------- */

class EpisodeAdapter(private val onPlay: (JSONObject) -> Unit) : RecyclerView.Adapter<EpisodeAdapter.VH>() {
    var episodes: List<JSONObject> = emptyList()
        @SuppressLint("NotifyDataSetChanged")
        set(v) { field = v; notifyDataSetChanged() }

    var coverId: String? = null
    var progress: Map<String, Pair<Int, Int>> = emptyMap()

    class VH(v: View) : RecyclerView.ViewHolder(v) {
        val box: View = v.findViewById(R.id.eThumbBox)
        val thumb: ImageView = v.findViewById(R.id.eThumb)
        val bar: ProgressBar = v.findViewById(R.id.eProgress)
        val title: TextView = v.findViewById(R.id.eTitle)
        val info: TextView = v.findViewById(R.id.eInfo)
        val plot: TextView = v.findViewById(R.id.ePlot)
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
        val h = VH(inflate(parent, R.layout.item_episode))
        h.box.clipToOutline = true
        return h
    }

    override fun getItemCount() = episodes.size

    override fun onBindViewHolder(h: VH, position: Int) {
        val e = episodes[position]
        val id = e.s("id") ?: ""
        h.title.text = "${e.n("episode")}. Episódio ${e.n("episode")}"
        h.thumb.poster(if (e.bool("has_image")) id else coverId)
        val p = progress[id]
        if (p != null && p.first > 20 && p.second > 0) {
            h.bar.progress = (p.first * 100 / p.second).coerceIn(3, 100)
            h.bar.visibility = View.VISIBLE
            h.info.text = if (Resume.finished(p.first, p.second)) "Visto" else minutesLeft(p.first, p.second)
        } else {
            h.bar.visibility = View.GONE
            h.info.text = if (p != null && p.second > 0) "${(p.second + 59) / 60} min" else ""
        }
        val plot = e.s("plot")
        h.plot.text = plot ?: ""
        h.plot.visibility = if (plot.isNullOrBlank()) View.GONE else View.VISIBLE
        h.itemView.setOnClickListener { onPlay(e) }
    }
}
