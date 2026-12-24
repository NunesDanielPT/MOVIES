package pt.moviesflix.app

import android.annotation.SuppressLint
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
import android.widget.ProgressBar
import android.widget.TextView
import androidx.annotation.OptIn
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.bumptech.glide.Glide
import kotlinx.coroutines.launch
import org.json.JSONObject
import pt.moviesflix.core.*

@OptIn(UnstableApi::class)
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
    private lateinit var castList: RecyclerView
    private lateinit var tabEpisodes: View
    private lateinit var tabSimilar: View
    private lateinit var tabCast: View
    private lateinit var listIcon: ImageView
    private lateinit var loading: ProgressBar
    private lateinit var trailerView: PlayerView
    private lateinit var btnMute: ImageView
    private lateinit var trailerProgress: ProgressBar
    private lateinit var playBig: View

    private var series: SeriesInfo? = null
    private var season = 0
    private var playId: String? = null
    private var playResume = true
    private var similarLoaded = false
    private var firstLoad = true
    private var detailsLoaded = false
    private var imdbid: String? = null
    private var trailer: ExoPlayer? = null
    private var trailerUrl: String? = null
    private var trailerMime: String? = null
    private var muted = true
    private var tab = "episodes"
    private val handler = Handler(Looper.getMainLooper())
    private val trailerTick = object : Runnable {
        override fun run() {
            trailer?.let { p -> if (p.duration > 0) trailerProgress.progress = (p.currentPosition * 1000 / p.duration).toInt() }
            handler.postDelayed(this, 500)
        }
    }

    private val episodeAdapter = EpisodeAdapter { e -> e.s("id")?.let { Nav.play(this, it, resume = true) } }
    private val similarAdapter by lazy { PosterAdapter({ Preview.show(this, it) }, columns = 3) }
    private val castAdapter = CastAdapter()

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
        castList = findViewById(R.id.castList)
        tabEpisodes = findViewById(R.id.tabEpisodes)
        tabSimilar = findViewById(R.id.tabSimilar)
        tabCast = findViewById(R.id.tabCast)
        listIcon = findViewById(R.id.btnListIcon)
        loading = findViewById(R.id.loading)
        trailerView = findViewById(R.id.trailerView)
        btnMute = findViewById(R.id.btnMute)
        trailerProgress = findViewById(R.id.trailerProgress)
        playBig = findViewById(R.id.playBig)

        val box = findViewById<View>(R.id.backdropBox)
        box.layoutParams = box.layoutParams.apply { height = resources.displayMetrics.widthPixels * 9 / 16 }
        findViewById<ImageView>(R.id.backdrop).poster(card.imageId)
        findViewById<TextView>(R.id.dTitle).text = card.title
        findViewById<TextView>(R.id.dPlot).text = card.plot ?: ""
        setMeta(year = card.year, cert = null, runtime = null, rating = card.rating?.substringBefore('/'))
        val genres = genresText(card.genre, ", ")
        findViewById<TextView>(R.id.dGenres).text = if (genres.isNotEmpty()) label("Géneros: ", genres) else ""

        episodes.layoutManager = LinearLayoutManager(this)
        episodes.adapter = episodeAdapter
        similar.layoutManager = GridLayoutManager(this, 3)
        similar.adapter = similarAdapter
        castList.layoutManager = GridLayoutManager(this, 3)
        castList.adapter = castAdapter

        findViewById<View>(R.id.btnBack).setOnClickListener { finish() }
        findViewById<View>(R.id.backdropShade).setOnClickListener { play(playResume) }
        btnPlay.setOnClickListener { play(playResume) }
        btnRestart.setOnClickListener { play(false) }
        findViewById<View>(R.id.btnShare).setOnClickListener { Nav.share(this, card) }
        findViewById<View>(R.id.btnList).setOnClickListener { toggleList() }
        findViewById<View>(R.id.btnTrailer).setOnClickListener { restartTrailerWithSound() }
        btnMute.setOnClickListener { setMuted(!muted) }
        btnSeason.setOnClickListener { seasonMenu() }
        tabEpisodes.setOnClickListener { selectTab("episodes") }
        tabSimilar.setOnClickListener { selectTab("similar") }
        tabCast.setOnClickListener { selectTab("cast") }

        tabEpisodes.visibility = if (card.isSeries) View.VISIBLE else View.GONE
        updateListIcon()
        selectTab(if (card.isSeries) "episodes" else "similar")
    }

    override fun onResume() {
        super.onResume()
        load()
        trailer?.play()
    }

    override fun onPause() {
        trailer?.pause()
        super.onPause()
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        trailer?.release()
        trailer = null
        super.onDestroy()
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
        if (!detailsLoaded) loadDetails()
    }

    private suspend fun loadMovie() {
        val id = card.id ?: return
        playId = id
        if (imdbid == null) {
            val m = Api.obj("/media/${Api.enc(id)}?lite=1")
            imdbid = m.s("imdbid")
            if (card.plot == null) m.s("plot")?.let { findViewById<TextView>(R.id.dPlot).text = it }
        }
        val (pos, dur) = Resume.progress(id)
        showResume(Resume.started(pos, dur), pos, dur, "")
    }

    private suspend fun loadSeries() {
        val s = Resume.series(card.seriesKey ?: card.title)
        series = s
        imdbid = imdbid ?: s.json.s("imdbid")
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

    /* ---------------- ficha do IMDb ---------------- */

    /** TMDB: fundo largo, logótipo do título e frase (quando o servidor tem a chave do TMDB) */
    private fun applyTmdb(d: JSONObject) {
        d.s("backdrop")?.let { url ->
            Glide.with(this).load(url).centerCrop().into(findViewById<ImageView>(R.id.backdrop))
        }
        d.s("tagline")?.let { t -> findViewById<TextView>(R.id.dTagline).apply { text = t; visibility = View.VISIBLE } }
        val logoUrl = d.s("logo") ?: return
        val logo = findViewById<ImageView>(R.id.dLogo)
        val title = findViewById<TextView>(R.id.dTitle)
        Glide.with(this).load(logoUrl).into(object : com.bumptech.glide.request.target.CustomTarget<android.graphics.drawable.Drawable>() {
            override fun onResourceReady(res: android.graphics.drawable.Drawable, t: com.bumptech.glide.request.transition.Transition<in android.graphics.drawable.Drawable>?) {
                logo.setImageDrawable(res)
                logo.visibility = View.VISIBLE
                title.visibility = View.GONE
                logo.contentDescription = title.text
            }
            override fun onLoadCleared(p: android.graphics.drawable.Drawable?) { }
        })
    }

    private suspend fun loadDetails() {
        val id = imdbid ?: return
        detailsLoaded = true
        val d = try {
            Api.obj("/title/${Api.enc(id)}?type=${if (card.isSeries) "series" else "movies"}")
        } catch (e: Exception) { return }

        (d.s("plotLocal") ?: d.s("plot"))?.let { findViewById<TextView>(R.id.dPlot).text = it }
        applyTmdb(d)
        val runtime = d.n("runtime").takeIf { it > 0 }
        val rating = if (d.has("rating") && !d.isNull("rating")) d.optDouble("rating").let { r -> if (r % 1.0 == 0.0) r.toInt().toString() else "%.1f".format(r).replace('.', ',') } else card.rating?.substringBefore('/')
        setMeta(year = d.s("years") ?: card.year, cert = d.s("certificate"), runtime = runtime, rating = rating)

        val genres = d.optJSONArray("genres")?.strings().orEmpty()
        if (genres.isNotEmpty()) findViewById<TextView>(R.id.dGenres).text = label("Géneros: ", genres.joinToString(", "))

        // elenco e equipa
        val cast = d.optJSONArray("cast")?.objects().orEmpty()
        val castView = findViewById<TextView>(R.id.dCast)
        if (cast.isNotEmpty()) {
            castView.text = label("Com: ", cast.take(4).mapNotNull { it.s("name") }.joinToString(", ") + if (cast.size > 4) "… mais" else "")
            castView.visibility = View.VISIBLE
            castView.setOnClickListener { selectTab("cast") }
            castAdapter.items = cast
            tabCast.visibility = View.VISIBLE
        }
        val directors = d.optJSONArray("directors")?.strings().orEmpty()
        val creators = d.optJSONArray("creators")?.strings().orEmpty()
        val writers = d.optJSONArray("writers")?.strings().orEmpty()
        val crew = when {
            directors.isNotEmpty() -> label("Realização: ", directors.take(3).joinToString(", "))
            creators.isNotEmpty() -> label("Criação: ", creators.take(3).joinToString(", "))
            writers.isNotEmpty() -> label("Argumento: ", writers.take(3).joinToString(", "))
            else -> null
        }
        if (crew != null) findViewById<TextView>(R.id.dCrew).apply { text = crew; visibility = View.VISIBLE }

        // episódios com nome, sinopse e imagem
        val eps = d.optJSONArray("episodes")?.objects().orEmpty()
        if (eps.isNotEmpty()) {
            episodeAdapter.imdb = eps.associateBy { it.n("season") to it.n("episode") }
            episodeAdapter.refresh()
        }

        // trailer do IMDb a tocar sem som no topo
        val t = d.optJSONObject("trailer")
        if (t != null && t.s("type") == "imdb" && t.s("url") != null) {
            trailerUrl = t.s("url")
            trailerMime = t.s("mime")
            findViewById<View>(R.id.btnTrailer).visibility = View.VISIBLE
            findViewById<View>(R.id.actionsSpace).visibility = View.GONE
            startTrailer()
        }
    }

    private fun startTrailer() {
        val url = trailerUrl ?: return
        if (trailer != null) return
        val http = OkHttpDataSource.Factory(Api.http).setUserAgent("Mozilla/5.0 (Linux; Android) MOVIESFLIX")
        val p = ExoPlayer.Builder(this)
            .setMediaSourceFactory(DefaultMediaSourceFactory(DefaultDataSource.Factory(this, http)))
            .build()
        val item = MediaItem.Builder().setUri(Uri.parse(url))
        if (trailerMime?.contains("mpegurl", true) == true) item.setMimeType(MimeTypes.APPLICATION_M3U8)
        p.setMediaItem(item.build())
        p.volume = 0f
        p.repeatMode = Player.REPEAT_MODE_OFF
        p.addListener(object : Player.Listener {
            override fun onRenderedFirstFrame() {
                trailerView.visibility = View.VISIBLE
                playBig.visibility = View.GONE
                btnMute.visibility = View.VISIBLE
                trailerProgress.visibility = View.VISIBLE
            }

            override fun onPlaybackStateChanged(state: Int) {
                if (state == Player.STATE_ENDED) {
                    // no fim volta a mostrar a imagem
                    trailerView.visibility = View.INVISIBLE
                    playBig.visibility = View.VISIBLE
                    btnMute.visibility = View.GONE
                    trailerProgress.visibility = View.GONE
                }
            }
        })
        trailerView.player = p
        p.prepare()
        p.playWhenReady = true
        trailer = p
        handler.post(trailerTick)
    }

    private fun setMuted(m: Boolean) {
        muted = m
        trailer?.volume = if (m) 0f else 1f
        btnMute.setImageResource(if (m) R.drawable.ic_volume_off else R.drawable.ic_volume_up)
    }

    private fun restartTrailerWithSound() {
        findViewById<androidx.core.widget.NestedScrollView>(R.id.scroll).smoothScrollTo(0, 0)
        if (trailer == null) startTrailer()
        trailer?.let { it.seekTo(0); it.play() }
        setMuted(false)
    }

    /* ---------------- interface ---------------- */

    private fun label(head: String, value: String): CharSequence = SpannableStringBuilder().apply {
        append(head, ForegroundColorSpan(0xFF8C8C8C.toInt()), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        append(value)
    }

    private fun setMeta(year: String?, cert: String?, runtime: Int?, rating: String?) {
        findViewById<TextView>(R.id.mYear).apply { text = year ?: ""; visibility = if (year.isNullOrBlank()) View.GONE else View.VISIBLE }
        findViewById<TextView>(R.id.mCert).apply { text = cert ?: ""; visibility = if (cert.isNullOrBlank()) View.GONE else View.VISIBLE }
        val rt = when {
            runtime == null -> null
            card.isSeries -> series?.seasons?.size?.let { if (it == 1) "1 temporada" else "$it temporadas" }
            runtime >= 60 -> "${runtime / 60}h ${runtime % 60}m"
            else -> "${runtime}m"
        } ?: if (card.isSeries && card.seasons > 0) (if (card.seasons == 1) "1 temporada" else "${card.seasons} temporadas") else null
        findViewById<TextView>(R.id.mRuntime).apply { text = rt ?: ""; visibility = if (rt == null) View.GONE else View.VISIBLE }
        findViewById<TextView>(R.id.mRating).apply { text = rating?.let { "★ $it" } ?: ""; visibility = if (rating.isNullOrBlank()) View.GONE else View.VISIBLE }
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
        val labels = s.seasons.map { (num, eps) -> (if (num == 0) "Extras" else "Temporada $num") + "  ·  ${eps.size} ep." }
        GlassMenu.show(this, labels, season) { pickSeason(it) }
    }

    private fun selectTab(t: String) {
        tab = t
        tabEpisodes.isSelected = t == "episodes"
        tabSimilar.isSelected = t == "similar"
        tabCast.isSelected = t == "cast"
        val eps = t == "episodes" && card.isSeries
        btnSeason.visibility = if (eps) View.VISIBLE else View.GONE
        episodes.visibility = if (eps) View.VISIBLE else View.GONE
        similar.visibility = if (t == "similar") View.VISIBLE else View.GONE
        castList.visibility = if (t == "cast") View.VISIBLE else View.GONE
        if (t == "similar" && !similarLoaded) loadSimilar()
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

/** elenco com fotos e personagens (ficha do IMDb) */
class CastAdapter : RecyclerView.Adapter<CastAdapter.VH>() {
    var items: List<JSONObject> = emptyList()
        @SuppressLint("NotifyDataSetChanged")
        set(v) { field = v; notifyDataSetChanged() }

    class VH(v: View) : RecyclerView.ViewHolder(v) {
        val photo: ImageView = v.findViewById(R.id.cPhoto)
        val name: TextView = v.findViewById(R.id.cName)
        val role: TextView = v.findViewById(R.id.cRole)
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
        val h = VH(LayoutInflater.from(parent.context).inflate(R.layout.item_cast, parent, false))
        h.photo.clipToOutline = true
        return h
    }

    override fun getItemCount() = items.size

    override fun onBindViewHolder(h: VH, position: Int) {
        val c = items[position]
        h.name.text = c.s("name") ?: ""
        h.role.text = c.s("character") ?: ""
        val photo = c.s("photo")
        if (photo != null) Glide.with(h.photo).load(photo).centerCrop().into(h.photo)
        else {
            Glide.with(h.photo).clear(h.photo)
            h.photo.setImageResource(R.drawable.ic_person)
            h.photo.setPadding(24, 24, 24, 24)
        }
        if (photo != null) h.photo.setPadding(0, 0, 0, 0)
    }
}
