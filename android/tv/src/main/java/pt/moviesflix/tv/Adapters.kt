package pt.moviesflix.tv

import pt.moviesflix.core.*

import android.annotation.SuppressLint
import android.graphics.Rect
import android.view.KeyEvent
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
import android.widget.ProgressBar
import android.widget.TextView
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.bumptech.glide.Glide
import org.json.JSONObject

private fun focusZoom(v: View, has: Boolean, scale: Float) {
    v.animate().scaleX(if (has) scale else 1f).scaleY(if (has) scale else 1f).setDuration(140).start()
    v.translationZ = if (has) 12f else 0f
}

/** impede que o foco "salte" para outra linha ao chegar ao fim de uma lista horizontal */
private fun edgeKeys(holder: RecyclerView.ViewHolder, count: () -> Int) = View.OnKeyListener { _, code, ev ->
    if (ev.action != KeyEvent.ACTION_DOWN) return@OnKeyListener false
    val p = holder.bindingAdapterPosition
    (code == KeyEvent.KEYCODE_DPAD_RIGHT && p == count() - 1) || (code == KeyEvent.KEYCODE_DPAD_LEFT && p == 0)
}

/* ---------------- cartaz (filme / série / episódio) ---------------- */

class CardAdapter(
    private val onFocus: (Card) -> Unit,
    private val onClick: (Card) -> Unit,
    private val horizontal: Boolean = true,
    /** manter OK carregado (ex.: abrir o detalhe de um filme, quando OK já o põe a dar) */
    private val onLong: ((Card) -> Unit)? = null,
) : RecyclerView.Adapter<CardAdapter.VH>() {

    var items: List<Card> = emptyList()
        @SuppressLint("NotifyDataSetChanged")
        set(v) { field = v; notifyDataSetChanged() }

    class VH(v: View) : RecyclerView.ViewHolder(v) {
        val poster: ImageView = v.findViewById(R.id.poster)
        val title: TextView = v.findViewById(R.id.fallbackTitle)
        val badge: TextView = v.findViewById(R.id.badge)
        val progress: ProgressBar = v.findViewById(R.id.progress)
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
        val v = LayoutInflater.from(parent.context).inflate(R.layout.item_card, parent, false)
        v.clipToOutline = true
        return VH(v)
    }

    override fun getItemCount() = items.size

    override fun onBindViewHolder(h: VH, position: Int) {
        val c = items[position]
        h.title.text = c.title
        val url = Api.imageUrl(c.imageId)
        if (url != null) {
            Glide.with(h.poster).load(url).centerCrop().into(h.poster)
        } else {
            Glide.with(h.poster).clear(h.poster)
            h.poster.setImageDrawable(null)
        }
        when {
            c.isEpisode -> { h.badge.text = "T${c.season}:E${c.episode}"; h.badge.visibility = View.VISIBLE }
            c.isSeries -> { h.badge.text = "SÉRIE"; h.badge.visibility = View.VISIBLE }
            else -> h.badge.visibility = View.GONE
        }
        if (c.duration > 0 && c.position > 0) {
            h.progress.progress = (c.position * 100 / c.duration).coerceIn(2, 100)
            h.progress.visibility = View.VISIBLE
        } else h.progress.visibility = View.GONE

        h.itemView.setOnFocusChangeListener { v, has ->
            focusZoom(v, has, 1.12f)
            if (has) onFocus(c)
        }
        h.itemView.setOnClickListener { onClick(c) }
        if (onLong != null) h.itemView.setOnLongClickListener { onLong.invoke(c); true }
        else h.itemView.setOnLongClickListener(null)
        h.itemView.setOnKeyListener(if (horizontal) edgeKeys(h) { items.size } else null)
    }
}

/* ---------------- linhas da página inicial ---------------- */

class RowsAdapter(
    private val onFocus: (Card) -> Unit,
    private val onClick: (Card) -> Unit,
    private val onLong: ((Card) -> Unit)? = null,
) : RecyclerView.Adapter<RowsAdapter.VH>() {

    var rows: List<Row> = emptyList()
        @SuppressLint("NotifyDataSetChanged")
        set(v) { field = v; notifyDataSetChanged() }

    private val pool = RecyclerView.RecycledViewPool().apply { setMaxRecycledViews(0, 40) }

    inner class VH(v: View) : RecyclerView.ViewHolder(v) {
        val title: TextView = v.findViewById(R.id.rowTitle)
        val list: RecyclerView = v.findViewById(R.id.rowList)
        val adapter = CardAdapter(onFocus, onClick, onLong = onLong)

        init {
            list.layoutManager = TvHorizontalLayoutManager(v.context)
            list.adapter = adapter
            list.setRecycledViewPool(pool)
            list.itemAnimator = null
        }
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int) =
        VH(LayoutInflater.from(parent.context).inflate(R.layout.item_row, parent, false))

    override fun getItemCount() = rows.size

    override fun onBindViewHolder(h: VH, position: Int) {
        val r = rows[position]
        h.title.text = r.title
        h.adapter.items = r.items
        h.list.scrollToPosition(0)
    }
}

/* ---------------- temporadas (botões) ---------------- */

/** pickOnFocus: temporadas mudam ao passar com o foco; géneros só com OK (filtrar a cada passo era pesado) */
class ChipAdapter(private val pickOnFocus: Boolean = true, private val onPick: (Int) -> Unit) : RecyclerView.Adapter<ChipAdapter.VH>() {
    var labels: List<String> = emptyList()
        @SuppressLint("NotifyDataSetChanged")
        set(v) { field = v; notifyDataSetChanged() }

    var selected = 0
        @SuppressLint("NotifyDataSetChanged")
        set(v) { field = v; notifyDataSetChanged() }

    class VH(v: View) : RecyclerView.ViewHolder(v) { val text = v as TextView }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int) =
        VH(LayoutInflater.from(parent.context).inflate(R.layout.item_chip, parent, false))

    override fun getItemCount() = labels.size

    override fun onBindViewHolder(h: VH, position: Int) {
        h.text.text = labels[position]
        h.text.isSelected = position == selected
        h.text.setOnClickListener { onPick(h.bindingAdapterPosition) }
        h.text.setOnFocusChangeListener { _, has -> if (pickOnFocus && has && h.bindingAdapterPosition != selected) onPick(h.bindingAdapterPosition) }
        h.text.setOnKeyListener(edgeKeys(h) { labels.size })
    }
}

/* ---------------- episódios ---------------- */

class EpisodeAdapter(
    private val onFocus: (JSONObject) -> Unit,
    private val onClick: (JSONObject) -> Unit,
) : RecyclerView.Adapter<EpisodeAdapter.VH>() {

    var episodes: List<JSONObject> = emptyList()
        @SuppressLint("NotifyDataSetChanged")
        set(v) { field = v; notifyDataSetChanged() }

    var coverId: String? = null
    var progress: Map<String, Pair<Int, Int>> = emptyMap()
    /** ficha do IMDb por (temporada, episódio) */
    var imdb: Map<Pair<Int, Int>, JSONObject> = emptyMap()

    @SuppressLint("NotifyDataSetChanged")
    fun refresh() = notifyDataSetChanged()

    class VH(v: View) : RecyclerView.ViewHolder(v) {
        val image: ImageView = v.findViewById(R.id.epImage)
        val label: TextView = v.findViewById(R.id.epLabel)
        val bar: ProgressBar = v.findViewById(R.id.epProgress)
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
        val v = LayoutInflater.from(parent.context).inflate(R.layout.item_episode, parent, false)
        v.clipToOutline = true
        return VH(v)
    }

    override fun getItemCount() = episodes.size

    override fun onBindViewHolder(h: VH, position: Int) {
        val e = episodes[position]
        val id = e.s("id") ?: ""
        val info = imdb[e.n("season") to e.n("episode")]
        val name = info?.s("title")?.takeUnless { Regex("^(Episode|Episódio) #?\\d", RegexOption.IGNORE_CASE).containsMatchIn(it) }
        h.label.text = if (name != null) "${e.n("episode")}. $name" else "Episódio ${e.n("episode")}"
        val img = if (e.bool("has_image")) id else coverId
        val url = Api.imageUrl(img)
        if (url != null) Glide.with(h.image).load(url).centerCrop().into(h.image)
        else { Glide.with(h.image).clear(h.image); h.image.setImageDrawable(null) }
        val p = progress[id]
        if (p != null && p.first > 0 && p.second > 0) {
            h.bar.progress = (p.first * 100 / p.second).coerceIn(2, 100)
            h.bar.visibility = View.VISIBLE
        } else h.bar.visibility = View.GONE
        h.itemView.setOnFocusChangeListener { v, has -> focusZoom(v, has, 1.08f); if (has) onFocus(e) }
        h.itemView.setOnClickListener { onClick(e) }
        h.itemView.setOnKeyListener(edgeKeys(h) { episodes.size })
    }
}

/* ---------------- grelha (Filmes / Séries / A minha lista) com o comando ---------------- */

/**
 * GridLayoutManager para o D-pad: ao descer/subir para uma linha que ainda não está desenhada
 * (a manter o botão carregado o foco anda mais depressa do que o scroll), faz scroll primeiro e
 * só depois passa o foco — em vez de o sistema procurar "o mais próximo" fora da grelha
 * (que era o menu de cima, e daí voltava para a grelha: o loop).
 * Na última linha ▼ fica onde está; no fim de cada linha ▶/◀ não salta para a linha seguinte.
 */
class TvGridLayoutManager(context: android.content.Context, span: Int) :
    androidx.recyclerview.widget.GridLayoutManager(context, span) {

    override fun onInterceptFocusSearch(focused: View, direction: Int): View? {
        val item = findContainingItemView(focused) ?: return super.onInterceptFocusSearch(focused, direction)
        val pos = getPosition(item)
        val count = itemCount
        if (pos == RecyclerView.NO_POSITION || count == 0) return super.onInterceptFocusSearch(focused, direction)
        var target = when (direction) {
            View.FOCUS_DOWN -> pos + spanCount
            View.FOCUS_UP -> pos - spanCount
            View.FOCUS_RIGHT -> if ((pos + 1) % spanCount == 0) return focused else pos + 1
            View.FOCUS_LEFT -> if (pos % spanCount == 0) return focused else pos - 1
            else -> return super.onInterceptFocusSearch(focused, direction)
        }
        if (target < 0) return null // ▲ na 1.ª linha → menu de cima (comportamento normal)
        if (target >= count) {
            if (direction != View.FOCUS_DOWN) return focused
            // linha seguinte incompleta → último cartaz; já na última linha → fica
            val lastRowStart = (count - 1) - (count - 1) % spanCount
            if (pos >= lastRowStart) return focused
            target = count - 1
        }
        findViewByPosition(target)?.let { return it }
        // ainda não existe: scroll até lá e foco quando estiver desenhado
        scrollToPosition(target)
        val t = target
        postOnAnimation { findViewByPosition(t)?.requestFocus() ?: postOnAnimation { findViewByPosition(t)?.requestFocus() } }
        return focused
    }
}

/* ---------------- linhas da página inicial com o comando ---------------- */

/**
 * LinearLayoutManager das linhas (Início) para o D-pad:
 *  - a linha com o foco fica sempre encostada ao topo da lista: andar ◀/▶ dentro de uma linha
 *    já não faz a lista subir sozinha (antes cada cartaz ampliado empurrava-a um bocadinho)
 *  - ▲/▼ passam SEMPRE para a linha de cima/baixo, para o cartaz mais perto na horizontal
 *    (antes, se a linha de cima já não estava desenhada, o foco saltava para o menu)
 *  - ▲ na 1.ª linha vai para o menu; ▼ na última fica onde está
 */
class TvRowsLayoutManager(context: android.content.Context) : LinearLayoutManager(context) {

    override fun requestChildRectangleOnScreen(
        parent: RecyclerView, child: View, rect: Rect, immediate: Boolean, focusedChildVisible: Boolean,
    ): Boolean {
        val dy = child.top - parent.paddingTop
        if (dy == 0) return false
        if (immediate) parent.scrollBy(0, dy) else parent.smoothScrollBy(0, dy)
        return true
    }

    override fun onInterceptFocusSearch(focused: View, direction: Int): View? {
        if (direction != View.FOCUS_UP && direction != View.FOCUS_DOWN) return null
        val row = findContainingItemView(focused) ?: return null
        val pos = getPosition(row)
        if (pos == RecyclerView.NO_POSITION) return null
        val target = if (direction == View.FOCUS_DOWN) pos + 1 else pos - 1
        if (target < 0) return null // menu de cima
        if (target >= itemCount) return focused
        val x = centerX(focused)
        findViewByPosition(target)?.let { r -> nearestCard(r, x)?.let { return it } }
        // a linha ainda não está desenhada: scroll até lá e foco quando estiver
        scrollToPositionWithOffset(target, 0)
        postOnAnimation {
            val r = findViewByPosition(target)
            (r?.let { nearestCard(it, x) })?.requestFocus()
                ?: postOnAnimation { findViewByPosition(target)?.let { nearestCard(it, x) }?.requestFocus() }
        }
        return focused
    }

    private fun centerX(v: View): Int {
        val loc = IntArray(2); v.getLocationOnScreen(loc)
        return loc[0] + v.width / 2
    }

    /** o cartaz (já desenhado) da linha com o centro mais perto de x */
    private fun nearestCard(row: View, x: Int): View? {
        val list = row.findViewById<RecyclerView>(R.id.rowList) ?: return null
        var best: View? = null
        var bestD = Int.MAX_VALUE
        for (i in 0 until list.childCount) {
            val c = list.getChildAt(i)
            if (!c.isFocusable) continue
            val d = kotlin.math.abs(centerX(c) - x)
            if (d < bestD) { bestD = d; best = c }
        }
        return best
    }
}

/**
 * Lista horizontal para o D-pad: ◀/▶ passam sempre para o cartaz ao lado, mesmo que ainda não esteja
 * desenhado (fora do ecrã) — faz scroll primeiro. Antes, na ponta do ecrã o foco saltava para o menu.
 */
class TvHorizontalLayoutManager(context: android.content.Context) :
    LinearLayoutManager(context, RecyclerView.HORIZONTAL, false) {

    override fun onInterceptFocusSearch(focused: View, direction: Int): View? {
        if (direction != View.FOCUS_LEFT && direction != View.FOCUS_RIGHT) return null
        val item = findContainingItemView(focused) ?: return null
        val pos = getPosition(item)
        if (pos == RecyclerView.NO_POSITION) return null
        val target = if (direction == View.FOCUS_RIGHT) pos + 1 else pos - 1
        if (target < 0 || target >= itemCount) return focused
        findViewByPosition(target)?.let { return it }
        scrollToPosition(target)
        postOnAnimation { findViewByPosition(target)?.requestFocus() ?: postOnAnimation { findViewByPosition(target)?.requestFocus() } }
        return focused
    }
}
