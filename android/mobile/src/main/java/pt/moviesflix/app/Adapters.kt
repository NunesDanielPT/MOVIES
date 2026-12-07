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
        val top: TextView = v.findViewById(R.id.badgeTop)
        val recent: TextView = v.findViewById(R.id.badgeRecent)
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
        val isTop = c.key in Badges.top
        val recent = Badges.recentLabel(c)
        h.top.visibility = if (isTop) View.VISIBLE else View.GONE
        h.recent.text = recent ?: ""
        h.recent.visibility = if (recent != null) View.VISIBLE else View.GONE
        h.badge.visibility = if (c.isSeries && !isTop && recent == null) View.VISIBLE else View.GONE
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
    data class Feature(val title: String, val items: List<Card>) : HomeItem()
    /** "Bem-vindo, Nome" + atalho para pedir um título */
    data class Welcome(val title: String, val text: String) : HomeItem()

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
    private val onRequest: () -> Unit = {},
) : RecyclerView.Adapter<RecyclerView.ViewHolder>() {

    var items: List<HomeItem> = emptyList()
        @SuppressLint("NotifyDataSetChanged")
        set(v) { field = v; notifyDataSetChanged() }

    private val pool = RecyclerView.RecycledViewPool()

    inner class FeatureVH(v: View) : RecyclerView.ViewHolder(v) {
        val section: TextView = v.findViewById(R.id.fSection)
        val box: View = v.findViewById(R.id.fImageBox)
        val image: ImageView = v.findViewById(R.id.fImage)
        val info: View = v.findViewById(R.id.fInfo)
        val title: TextView = v.findViewById(R.id.fTitle)
        val meta: TextView = v.findViewById(R.id.fMeta)
        val plot: TextView = v.findViewById(R.id.fPlot)
        val list: RecyclerView = v.findViewById(R.id.fList)
        val wide = WideAdapter(onOpen)

        init {
            list.layoutManager = LinearLayoutManager(v.context, RecyclerView.HORIZONTAL, false)
            list.adapter = wide
            list.itemAnimator = null
        }
    }

    class HeroVH(v: View) : RecyclerView.ViewHolder(v) {
        val card: View = v.findViewById(R.id.heroCard)
        val img: ImageView = v.findViewById(R.id.heroImg)
        val title: TextView = v.findViewById(R.id.heroTitle)
        val genres: TextView = v.findViewById(R.id.heroGenres)
        val plot: TextView = v.findViewById(R.id.heroPlot)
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
        is HomeItem.Feature -> 101
        is HomeItem.Welcome -> 102
        is HomeItem.RowItem -> it.type
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): RecyclerView.ViewHolder =
        when (viewType) {
            100 -> HeroVH(inflate(parent, R.layout.item_hero)).also { it.card.clipToOutline = true }
            101 -> FeatureVH(inflate(parent, R.layout.item_feature))
            102 -> WelcomeVH.create(parent)
            else -> RowVH(inflate(parent, R.layout.item_row), viewType)
        }

    override fun getItemCount() = items.size

    override fun onBindViewHolder(holder: RecyclerView.ViewHolder, position: Int) {
        when (val item = items[position]) {
            is HomeItem.Hero -> bindHero(holder as HeroVH, item.card)
            is HomeItem.Feature -> bindFeature(holder as FeatureVH, item)
            is HomeItem.Welcome -> (holder as WelcomeVH).bind(item, onRequest)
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
        h.card.layoutParams = h.card.layoutParams.apply { height = (w * 1.45f).toInt() }
        h.title.text = c.title
        val kind = if (c.isSeries) "Série" else "Filme"
        val g = genresText(c.genre)
        h.genres.text = android.text.SpannableStringBuilder().apply {
            append(kind, android.text.style.StyleSpan(android.graphics.Typeface.BOLD), android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            if (g.isNotEmpty()) append("  •  ").append(g)
        }
        h.plot.text = c.plot ?: ""
        h.plot.visibility = if (c.plot.isNullOrBlank()) View.GONE else View.VISIBLE
        h.play.text = if (c.isSeries) "▶  Ver série" else "▶  Ver filme"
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

    private fun bindFeature(h: FeatureVH, f: HomeItem.Feature) {
        val c = f.items.first()
        h.section.text = f.title
        val w = h.itemView.context.resources.displayMetrics.widthPixels
        h.box.layoutParams = h.box.layoutParams.apply { height = w * 9 / 16 }
        h.image.poster(c.imageId)
        h.title.text = c.title
        h.meta.text = listOfNotNull(
            c.genre?.split(',')?.firstOrNull()?.trim()?.takeIf { it.isNotEmpty() },
            if (c.isSeries) JSONObjectEpisodes.of(c)?.let { "$it episódios" } else null,
            c.year,
        ).joinToString("  •  ")
        h.plot.text = c.plot ?: ""
        h.plot.visibility = if (c.plot.isNullOrBlank()) View.GONE else View.VISIBLE
        h.box.setOnClickListener { onPlay(c) }
        h.info.setOnClickListener { onOpen(c) }
        h.wide.items = f.items.drop(1)
        h.list.visibility = if (f.items.size > 1) View.VISIBLE else View.GONE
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
    private val ranked: Boolean = false,
) : RecyclerView.Adapter<SearchRowAdapter.VH>() {

    /** lista completa (antes dos filtros Tudo/Filmes/Séries) */
    var allItems: List<Card> = emptyList()

    var items: List<Card> = emptyList()
        @SuppressLint("NotifyDataSetChanged")
        set(v) { field = v; notifyDataSetChanged() }

    class VH(v: View) : RecyclerView.ViewHolder(v) {
        val rank: TextView = v.findViewById(R.id.sRank)
        val image: ImageView = v.findViewById(R.id.sImage)
        val title: TextView = v.findViewById(R.id.sTitle)
        val meta: TextView = v.findViewById(R.id.sMeta)
        val play: View = v.findViewById(R.id.sPlay)
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
        val vh = VH(inflate(parent, R.layout.item_search_row))
        vh.image.clipToOutline = true // cantos arredondados (fundo thumb_round)
        return vh
    }

    override fun getItemCount() = items.size

    override fun onBindViewHolder(h: VH, position: Int) {
        val c = items[position]
        h.image.poster(c.imageId)
        h.title.text = c.title
        h.meta.text = listOfNotNull(
            if (c.isSeries) "Série" else "Filme",
            c.year,
            c.rating?.substringBefore('/')?.let { "★ $it" },
            c.genre?.split(',')?.firstOrNull()?.trim()?.takeIf { it.isNotEmpty() },
        ).joinToString("  ·  ")
        h.rank.visibility = if (ranked) View.VISIBLE else View.GONE
        h.rank.text = (position + 1).toString()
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
    /** ficha do IMDb por (temporada, episódio): nome, sinopse, imagem, duração */
    var imdb: Map<Pair<Int, Int>, JSONObject> = emptyMap()

    @SuppressLint("NotifyDataSetChanged")
    fun refresh() = notifyDataSetChanged()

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
        val info = imdb[e.n("season") to e.n("episode")]
        val name = info?.s("title")?.takeUnless { Regex("^(Episode|Episódio) #?\\d", RegexOption.IGNORE_CASE).containsMatchIn(it) }
        h.title.text = "${e.n("episode")}. ${name ?: "Episódio ${e.n("episode")}"}"
        val imdbImage = info?.s("image")
        if (!e.bool("has_image") && imdbImage != null) Glide.with(h.thumb).load(imdbImage).centerCrop().into(h.thumb)
        else h.thumb.poster(if (e.bool("has_image")) id else coverId)
        val runtime = info?.n("runtime")?.takeIf { it > 0 }
        val p = progress[id]
        if (p != null && p.first > 20 && p.second > 0) {
            h.bar.progress = (p.first * 100 / p.second).coerceIn(3, 100)
            h.bar.visibility = View.VISIBLE
            h.info.text = if (Resume.finished(p.first, p.second)) "Visto" else minutesLeft(p.first, p.second)
        } else {
            h.bar.visibility = View.GONE
            h.info.text = when {
                runtime != null -> "$runtime min"
                p != null && p.second > 0 -> "${(p.second + 59) / 60} min"
                else -> ""
            }
        }
        val plot = e.s("plot") ?: info?.s("plot")
        h.plot.text = plot ?: ""
        h.plot.visibility = if (plot.isNullOrBlank()) View.GONE else View.VISIBLE
        h.itemView.setOnClickListener { onPlay(e) }
    }
}

/* ---------------- cartões largos (linha das novidades) ---------------- */

class WideAdapter(private val onClick: (Card) -> Unit) : RecyclerView.Adapter<WideAdapter.VH>() {
    var items: List<Card> = emptyList()
        @SuppressLint("NotifyDataSetChanged")
        set(v) { field = v; notifyDataSetChanged() }

    class VH(v: View) : RecyclerView.ViewHolder(v) {
        val poster: ImageView = v.findViewById(R.id.poster)
        val fallback: TextView = v.findViewById(R.id.fallbackTitle)
        val title: TextView = v.findViewById(R.id.wTitle)
        val top: View = v.findViewById(R.id.badgeTop)
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
        val v = inflate(parent, R.layout.item_wide)
        v.clipToOutline = true
        return VH(v)
    }

    override fun getItemCount() = items.size

    override fun onBindViewHolder(h: VH, position: Int) {
        val c = items[position]
        h.fallback.text = c.title
        h.title.text = c.title
        h.poster.poster(c.imageId)
        h.top.visibility = if (c.key in Badges.top) View.VISIBLE else View.GONE
        h.itemView.setOnClickListener { onClick(c) }
    }
}

/** selos das capas: TOP 10 e "Adicionado recentemente" */
object Badges {
    var top: Set<String> = emptySet()
    private val fmt = java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US)

    fun recentLabel(c: Card): String? {
        val added = try { JSONObject(c.json).s("added") } catch (e: Exception) { null } ?: return null
        val day = try { fmt.parse(added.take(10)) } catch (e: Exception) { null } ?: return null
        val days = (System.currentTimeMillis() - day.time) / 86_400_000L
        return when {
            days < 0 -> null
            days <= 7 -> if (c.isSeries) "Novos episódios" else "Adicionado recentemente"
            else -> null
        }
    }
}

object JSONObjectEpisodes {
    fun of(c: Card): Int? = try { JSONObject(c.json).n("episodes").takeIf { it > 0 } } catch (e: Exception) { null }
}


/** cartão de boas-vindas (feito em código: avatar, "Bem-vindo, Nome", géneros preferidos e "Pedir um título") */
class WelcomeVH(root: android.widget.LinearLayout, val avatar: TextView, val title: TextView, val text: TextView, val btn: TextView) : RecyclerView.ViewHolder(root) {
    fun bind(w: HomeItem.Welcome, onRequest: () -> Unit) {
        val ctx = itemView.context
        title.text = w.title
        text.text = w.text
        btn.setOnClickListener { onRequest() }
        val radius = ctx.dp(8)
        val color = try { Api.prefs.userColor?.let { android.graphics.Color.parseColor(it) } } catch (_: Exception) { null } ?: android.graphics.Color.parseColor("#E50914")
        avatar.text = (Api.prefs.userName ?: "?").trim().take(1).uppercase()
        avatar.background = android.graphics.drawable.GradientDrawable().apply { cornerRadius = radius.toFloat(); setColor(color) }
        Api.avatarUrl()?.let { url ->
            com.bumptech.glide.Glide.with(ctx).load(url)
                .transform(com.bumptech.glide.load.resource.bitmap.CenterCrop(), com.bumptech.glide.load.resource.bitmap.RoundedCorners(radius))
                .into(object : com.bumptech.glide.request.target.CustomTarget<android.graphics.drawable.Drawable>() {
                    override fun onResourceReady(res: android.graphics.drawable.Drawable, t: com.bumptech.glide.request.transition.Transition<in android.graphics.drawable.Drawable>?) { avatar.background = res; avatar.text = "" }
                    override fun onLoadCleared(p: android.graphics.drawable.Drawable?) { }
                })
        }
    }

    companion object {
        fun create(parent: ViewGroup): WelcomeVH {
            val ctx = parent.context
            val root = android.widget.LinearLayout(ctx).apply {
                orientation = android.widget.LinearLayout.VERTICAL
                layoutParams = RecyclerView.LayoutParams(RecyclerView.LayoutParams.MATCH_PARENT, RecyclerView.LayoutParams.WRAP_CONTENT).apply {
                    setMargins(ctx.dp(16), ctx.dp(14), ctx.dp(16), ctx.dp(18))
                }
                setPadding(ctx.dp(16), ctx.dp(14), ctx.dp(16), ctx.dp(14))
                background = android.graphics.drawable.GradientDrawable(
                    android.graphics.drawable.GradientDrawable.Orientation.LEFT_RIGHT,
                    intArrayOf(android.graphics.Color.parseColor("#40E50914"), android.graphics.Color.parseColor("#CC1A1A1A")),
                ).apply { cornerRadius = ctx.dp(12).toFloat(); setStroke(ctx.dp(1), android.graphics.Color.parseColor("#22FFFFFF")) }
            }
            val top = android.widget.LinearLayout(ctx).apply { orientation = android.widget.LinearLayout.HORIZONTAL; gravity = android.view.Gravity.CENTER_VERTICAL }
            val avatar = TextView(ctx).apply {
                gravity = android.view.Gravity.CENTER
                setTextColor(android.graphics.Color.WHITE); textSize = 20f
                typeface = android.graphics.Typeface.DEFAULT_BOLD
            }
            top.addView(avatar, android.widget.LinearLayout.LayoutParams(ctx.dp(46), ctx.dp(46)).apply { marginEnd = ctx.dp(12) })
            val texts = android.widget.LinearLayout(ctx).apply { orientation = android.widget.LinearLayout.VERTICAL }
            val title = TextView(ctx).apply { setTextColor(android.graphics.Color.WHITE); textSize = 19f; typeface = android.graphics.Typeface.DEFAULT_BOLD }
            val text = TextView(ctx).apply { setTextColor(android.graphics.Color.parseColor("#CCFFFFFF")); textSize = 13.5f; setPadding(0, ctx.dp(2), 0, 0) }
            texts.addView(title); texts.addView(text)
            top.addView(texts, android.widget.LinearLayout.LayoutParams(0, android.widget.LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
            root.addView(top)
            val btn = TextView(ctx).apply {
                text = "📨  Falta algum filme ou série? Pede aqui  ›"
                setTextColor(android.graphics.Color.WHITE); textSize = 14f
                setPadding(ctx.dp(14), ctx.dp(10), ctx.dp(14), ctx.dp(10))
                background = android.graphics.drawable.GradientDrawable().apply { cornerRadius = ctx.dp(8).toFloat(); setColor(android.graphics.Color.parseColor("#22FFFFFF")); setStroke(ctx.dp(1), android.graphics.Color.parseColor("#33FFFFFF")) }
                isClickable = true; isFocusable = true
            }
            root.addView(btn, android.widget.LinearLayout.LayoutParams(android.widget.LinearLayout.LayoutParams.MATCH_PARENT, android.widget.LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = ctx.dp(12) })
            return WelcomeVH(root, avatar, title, text, btn)
        }
    }
}
