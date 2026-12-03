package pt.moviesflix.tv

import pt.moviesflix.core.*

import android.os.Bundle
import android.view.View
import android.widget.ImageView
import android.widget.ProgressBar
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.bumptech.glide.Glide
import kotlinx.coroutines.launch
import org.json.JSONObject

class DetailActivity : AppCompatActivity() {

    private lateinit var card: Card
    private lateinit var title: TextView
    private lateinit var meta: TextView
    private lateinit var plot: TextView
    private lateinit var btnPlay: TextView
    private lateinit var btnRestart: TextView
    private lateinit var btnList: TextView
    private lateinit var seasonsList: RecyclerView
    private lateinit var episodesList: RecyclerView
    private lateinit var loading: ProgressBar

    private var listKeys = setOf<String>()
    private var seasons: List<Pair<Int, List<JSONObject>>> = emptyList()
    private var seriesPlot: String? = null
    private var playId: String? = null
    private var playResume = true
    private var firstLoad = true

    private val chipAdapter = ChipAdapter { pickSeason(it) }
    private val episodeAdapter = EpisodeAdapter(
        onFocus = { e ->
            meta.text = "T${e.n("season")}:E${e.n("episode")}" + (card.year?.let { "   ·   $it" } ?: "")
            plot.text = e.s("plot") ?: seriesPlot ?: ""
        },
        onClick = { e -> e.s("id")?.let { Nav.play(this, it, resume = true) } },
    )

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_detail)
        card = Card.parse(intent.getStringExtra("card") ?: run { finish(); return })

        title = findViewById(R.id.title)
        meta = findViewById(R.id.meta)
        plot = findViewById(R.id.plot)
        btnPlay = findViewById(R.id.btnPlay)
        btnRestart = findViewById(R.id.btnRestart)
        btnList = findViewById(R.id.btnList)
        seasonsList = findViewById(R.id.seasonsList)
        episodesList = findViewById(R.id.episodesList)
        loading = findViewById(R.id.loading)

        seasonsList.layoutManager = LinearLayoutManager(this, RecyclerView.HORIZONTAL, false)
        seasonsList.adapter = chipAdapter
        seasonsList.itemAnimator = null
        episodesList.layoutManager = LinearLayoutManager(this, RecyclerView.HORIZONTAL, false)
        episodesList.adapter = episodeAdapter
        episodesList.itemAnimator = null

        title.text = card.title
        meta.text = card.meta()
        plot.text = card.plot ?: ""
        Api.imageUrl(card.imageId)?.let { Glide.with(this).load(it).centerCrop().into(findViewById<ImageView>(R.id.backdrop)) }

        btnPlay.setOnClickListener { playId?.let { Nav.play(this, it, playResume) } }
        btnRestart.setOnClickListener { playId?.let { Nav.play(this, it, resume = false) } }
        btnList.setOnClickListener { toggleList() }
        btnList.visibility = if (Api.prefs.loggedIn) View.VISIBLE else View.GONE
        btnPlay.requestFocus()
    }

    override fun onResume() {
        super.onResume()
        load() // volta a ler o progresso depois de ver
    }

    private fun load() = lifecycleScope.launch {
        if (firstLoad) loading.visibility = View.VISIBLE
        try {
            if (Api.prefs.loggedIn) {
                listKeys = try { Api.arr("/me/list/keys").strings().toSet() } catch (e: Exception) { listKeys }
                updateListButton()
            }
            if (card.isSeries) loadSeries() else loadMovie()
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            fail(e)
        } finally {
            loading.visibility = View.GONE
            firstLoad = false
        }
    }

    private suspend fun loadMovie() {
        val id = card.id ?: return
        playId = id
        if (card.plot == null) {
            val m = Api.obj("/media/${Api.enc(id)}?lite=1")
            m.s("plot")?.let { plot.text = it }
        }
        var pos = 0
        var dur = 0
        if (Api.prefs.loggedIn) {
            val p = Api.obj("/me/progress/${Api.enc(id)}")
            pos = p.n("position"); dur = p.n("duration")
        }
        val started = pos > 20 && (dur == 0 || pos < dur * 0.93)
        playResume = started
        btnPlay.text = if (started) "▶   Continuar" else "▶   Ver"
        btnRestart.visibility = if (started) View.VISIBLE else View.GONE
    }

    private suspend fun loadSeries() {
        val key = card.seriesKey ?: card.title
        val s = Api.obj("/series/${Api.enc(key)}")
        seriesPlot = s.s("plot") ?: card.plot
        if (plot.text.isNullOrEmpty()) plot.text = seriesPlot ?: ""
        seasons = (s.optJSONArray("seasons")?.objects() ?: emptyList()).map { se ->
            se.n("season") to (se.optJSONArray("episodes")?.objects() ?: emptyList())
        }.filter { it.second.isNotEmpty() }
        if (seasons.isEmpty()) return
        val all = seasons.flatMap { it.second }
        episodeAdapter.coverId = s.s("cover_id") ?: card.imageId

        // progresso de todos os episódios
        var progress = emptyMap<String, Pair<Int, Int>>()
        if (Api.prefs.loggedIn) {
            val ids = all.mapNotNull { it.s("id") }.take(500)
            val p = Api.call("/me/progress?ids=" + ids.joinToString(",") { Api.enc(it) }) as? JSONObject
            if (p != null) progress = p.keys().asSequence().associateWith { k ->
                val o = p.optJSONObject(k) ?: JSONObject()
                o.n("position") to o.n("duration")
            }
        }
        episodeAdapter.progress = progress

        // episódio a retomar: o último com progresso (ou o seguinte, se já terminou)
        var target = all.first()
        var resume = false
        val lastIdx = all.indexOfLast { (progress[it.s("id")]?.first ?: 0) > 20 }
        if (lastIdx >= 0) {
            val (pos, dur) = progress[all[lastIdx].s("id")]!!
            val finished = dur > 0 && pos >= dur * 0.93
            if (finished && lastIdx + 1 < all.size) target = all[lastIdx + 1]
            else { target = all[lastIdx]; resume = !finished }
        }
        playId = target.s("id")
        playResume = resume
        val code = "T${target.n("season")}:E${target.n("episode")}"
        btnPlay.text = if (resume) "▶   Continuar $code" else "▶   Ver $code"
        btnRestart.visibility = if (resume) View.VISIBLE else View.GONE

        chipAdapter.labels = seasons.map { if (it.first == 0) "Extras" else "Temporada ${it.first}" }
        seasonsList.visibility = View.VISIBLE
        episodesList.visibility = View.VISIBLE
        val seasonIdx = seasons.indexOfFirst { se -> se.second.any { it.s("id") == target.s("id") } }.coerceAtLeast(0)
        if (firstLoad || chipAdapter.selected >= seasons.size) pickSeason(seasonIdx)
        else pickSeason(chipAdapter.selected)
    }

    private fun pickSeason(i: Int) {
        if (i !in seasons.indices) return
        chipAdapter.selected = i
        episodeAdapter.episodes = seasons[i].second
        episodesList.scrollToPosition(0)
    }

    private fun updateListButton() {
        btnList.text = if (card.key in listKeys) "✓   Na minha lista" else "+   A minha lista"
    }

    private fun toggleList() = lifecycleScope.launch {
        val has = card.key in listKeys
        try {
            if (has) Api.call("/me/list?key=${Api.enc(card.key)}", "DELETE")
            else Api.call("/me/list", "POST", JSONObject().put("key", card.key))
            listKeys = if (has) listKeys - card.key else listKeys + card.key
            updateListButton()
        } catch (e: Exception) {
            fail(e)
        }
    }
}
