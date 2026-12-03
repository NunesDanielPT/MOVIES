package pt.moviesflix.app

import android.os.Bundle
import android.view.View
import android.widget.ImageView
import android.widget.ProgressBar
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.widget.PopupMenu
import androidx.lifecycle.lifecycleScope
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import kotlinx.coroutines.launch
import pt.moviesflix.core.*

class DetailActivity : AppCompatActivity() {

    private lateinit var card: Card
    private lateinit var btnPlay: TextView
    private lateinit var btnRestart: TextView
    private lateinit var resumeBox: View
    private lateinit var resumeBar: ProgressBar
    private lateinit var resumeText: TextView
    private lateinit var btnSeason: TextView
    private lateinit var episodes: RecyclerView
    private lateinit var similar: RecyclerView
    private lateinit var tabEpisodes: View
    private lateinit var tabSimilar: View
    private lateinit var listIcon: ImageView
    private lateinit var loading: ProgressBar

    private var series: SeriesInfo? = null
    private var season = 0
    private var playId: String? = null
    private var playResume = true
    private var similarLoaded = false
    private var firstLoad = true

    private val episodeAdapter = EpisodeAdapter { e -> e.s("id")?.let { Nav.play(this, it, resume = true) } }
    private val similarAdapter by lazy { PosterAdapter({ Preview.show(this, it) }, columns = 3) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_detail)
        card = Card.parse(intent.getStringExtra("card") ?: run { finish(); return })

        btnPlay = findViewById(R.id.btnPlay)
        btnRestart = findViewById(R.id.btnRestart)
        resumeBox = findViewById(R.id.resumeBox)
        resumeBar = findViewById(R.id.resumeBar)
        resumeText = findViewById(R.id.resumeText)
        btnSeason = findViewById(R.id.btnSeason)
        episodes = findViewById(R.id.episodes)
        similar = findViewById(R.id.similar)
        tabEpisodes = findViewById(R.id.tabEpisodes)
        tabSimilar = findViewById(R.id.tabSimilar)
        listIcon = findViewById(R.id.btnListIcon)
        loading = findViewById(R.id.loading)

        val box = findViewById<View>(R.id.backdropBox)
        box.layoutParams = box.layoutParams.apply { height = resources.displayMetrics.widthPixels * 9 / 16 }
        findViewById<ImageView>(R.id.backdrop).poster(card.imageId)
        findViewById<TextView>(R.id.dTitle).text = card.title
        findViewById<TextView>(R.id.dMeta).text = card.meta()
        findViewById<TextView>(R.id.dPlot).text = card.plot ?: ""
        val genres = genresText(card.genre, ", ")
        findViewById<TextView>(R.id.dGenres).text = if (genres.isNotEmpty()) "Géneros: $genres" else ""

        episodes.layoutManager = LinearLayoutManager(this)
        episodes.adapter = episodeAdapter
        similar.layoutManager = GridLayoutManager(this, 3)
        similar.adapter = similarAdapter

        findViewById<View>(R.id.btnBack).setOnClickListener { finish() }
        box.setOnClickListener { play(playResume) }
        btnPlay.setOnClickListener { play(playResume) }
        btnRestart.setOnClickListener { play(false) }
        findViewById<View>(R.id.btnShare).setOnClickListener { Nav.share(this, card) }
        findViewById<View>(R.id.btnList).setOnClickListener { toggleList() }
        btnSeason.setOnClickListener { seasonMenu() }
        tabEpisodes.setOnClickListener { selectTab(episodesTab = true) }
        tabSimilar.setOnClickListener { selectTab(episodesTab = false) }

        tabEpisodes.visibility = if (card.isSeries) View.VISIBLE else View.GONE
        updateListIcon()
        selectTab(episodesTab = card.isSeries)
    }

    override fun onResume() {
        super.onResume()
        load()
    }

    private fun play(resume: Boolean) {
        val id = playId ?: return
        Nav.play(this, id, resume)
    }

    private fun load() = lifecycleScope.launch {
        if (firstLoad) loading.visibility = View.VISIBLE
        try {
            Store.refreshList()
            updateListIcon()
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
        if (card.plot == null) Api.obj("/media/${Api.enc(id)}?lite=1").s("plot")?.let { findViewById<TextView>(R.id.dPlot).text = it }
        val (pos, dur) = Resume.progress(id)
        showResume(Resume.started(pos, dur), pos, dur, "")
    }

    private suspend fun loadSeries() {
        val s = Resume.series(card.seriesKey ?: card.title)
        series = s
        val plotView = findViewById<TextView>(R.id.dPlot)
        if (plotView.text.isNullOrEmpty()) plotView.text = s.json.s("plot") ?: ""
        episodeAdapter.coverId = s.json.s("cover_id") ?: card.imageId
        episodeAdapter.progress = s.progress
        playId = s.targetId
        val p = s.progress[s.targetId] ?: (0 to 0)
        showResume(s.resume, p.first, p.second, s.code(s.targetId))
        if (s.seasons.isEmpty()) return
        if (firstLoad) season = s.seasons.indexOfFirst { se -> se.second.any { it.s("id") == s.targetId } }.coerceAtLeast(0)
        pickSeason(season.coerceIn(0, s.seasons.size - 1))
    }

    private fun showResume(resume: Boolean, pos: Int, dur: Int, code: String) {
        playResume = resume
        val suffix = if (code.isNotEmpty()) " $code" else ""
        btnPlay.text = if (resume) "▶  Continuar$suffix" else "▶  Ver$suffix"
        btnRestart.visibility = if (resume) View.VISIBLE else View.GONE
        resumeBox.visibility = if (resume && dur > 0) View.VISIBLE else View.GONE
        if (resume && dur > 0) {
            resumeBar.progress = (pos * 100 / dur).coerceIn(3, 100)
            resumeText.text = minutesLeft(pos, dur)
        }
    }

    private fun pickSeason(i: Int) {
        val s = series ?: return
        season = i
        val (num, eps) = s.seasons[i]
        btnSeason.text = if (num == 0) "Extras" else "Temporada $num"
        episodeAdapter.episodes = eps
    }

    private fun seasonMenu() {
        val s = series ?: return
        val m = PopupMenu(this, btnSeason)
        s.seasons.forEachIndexed { i, (num, eps) ->
            m.menu.add(0, i, i, (if (num == 0) "Extras" else "Temporada $num") + "  (${eps.size} ep.)")
        }
        m.setOnMenuItemClickListener { pickSeason(it.itemId); true }
        m.show()
    }

    private fun selectTab(episodesTab: Boolean) {
        tabEpisodes.isSelected = episodesTab
        tabSimilar.isSelected = !episodesTab
        btnSeason.visibility = if (episodesTab && card.isSeries) View.VISIBLE else View.GONE
        episodes.visibility = if (episodesTab && card.isSeries) View.VISIBLE else View.GONE
        similar.visibility = if (!episodesTab) View.VISIBLE else View.GONE
        if (!episodesTab && !similarLoaded) loadSimilar()
    }

    /** títulos do mesmo género */
    private fun loadSimilar() {
        similarLoaded = true
        val g = card.genre?.split(',')?.firstOrNull()?.trim()
        lifecycleScope.launch {
            try {
                val type = if (card.isSeries) "series" else "movies"
                val path = if (g.isNullOrEmpty()) "/browse?type=$type&sort=hits" else "/browse?type=$type&genre=${Api.enc(g)}"
                similarAdapter.items = Card.list(Api.arr(path)).filter { it.key != card.key }.shuffled().take(18)
            } catch (e: Exception) {
                similarLoaded = false
                fail(e)
            }
        }
    }

    private fun updateListIcon() {
        listIcon.setImageResource(if (card.key in Store.listKeys) R.drawable.ic_check else R.drawable.ic_add)
    }

    private fun toggleList() = lifecycleScope.launch {
        try {
            val inList = Store.toggle(card.key)
            updateListIcon()
            toast(if (inList) "Adicionado à tua lista" else "Removido da tua lista")
        } catch (e: Exception) { fail(e) }
    }
}
