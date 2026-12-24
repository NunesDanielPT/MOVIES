package pt.moviesflix.tv

import pt.moviesflix.core.*

import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.annotation.OptIn
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.common.Format
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlaybackException
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.mediacodec.MediaCodecDecoderException
import androidx.media3.exoplayer.mediacodec.MediaCodecRenderer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Player da TV com controlos próprios, como o leitor do site:
 * título em cima; barra de tempo com miniaturas; ⏯ −10 s +10 s; Episódios, Legendas e Próximo episódio.
 *
 * Comando:
 *  - controlos escondidos: OK/⏯ pausa e mostra; ◀ ▶ escolhem o momento (com miniatura) e o vídeo salta
 *    para lá ao largar; ▲ ▼ mostram os controlos
 *  - controlos à vista: setas entre a barra e os botões; na barra, ◀ ▶ escolhem o momento e OK salta
 *  - ☰ Menu ou o botão de legendas do comando: aspeto das legendas
 *  - Voltar: fecha a lista de episódios / esconde os controlos / sai
 */
@OptIn(UnstableApi::class)
class PlayerActivity : AppCompatActivity() {

    companion object {
        private const val HIDE_MS = 5_000L
        private const val COMMIT_MS = 700L
        private const val SEEK_FIRST_MS = 10_000L
        private const val SEEK_REPEAT_MS = 220L
    }

    private lateinit var playerView: PlayerView
    private lateinit var overlay: View
    private lateinit var titleView: TextView
    private lateinit var subView: TextView
    private lateinit var pausedIcon: View
    private lateinit var timeBar: TimeBar
    private lateinit var remaining: TextView
    private lateinit var preview: View
    private lateinit var previewImg: ImageView
    private lateinit var previewTime: TextView
    private lateinit var btnPlay: ImageView
    private lateinit var btnEpisodes: TextView
    private lateinit var btnNext: TextView
    private lateinit var episodesPanel: View
    private lateinit var episodesTitle: TextView
    private lateinit var episodesList: LinearLayout
    private lateinit var skip: SkipOverlay

    private var player: ExoPlayer? = null
    /** formatos de som que este aparelho já não conseguiu descodificar (neste título) */
    private val badAudio = mutableSetOf<String>()
    private var thumbs: Thumbs? = null
    private var mediaId = ""
    private var nextId: String? = null
    private var nextLabel: String? = null
    private var seasonEpisodes: List<JSONObject> = emptyList()
    private var seasonNumber = 0
    private var episodeNames: Map<Pair<Int, Int>, String> = emptyMap()
    private var seriesKey: String? = null

    private val handler = Handler(Looper.getMainLooper())
    private val hideRunnable = Runnable { if (player?.isPlaying == true && scrubTarget == null && episodesPanel.visibility != View.VISIBLE) hideOverlay() }
    private val commitRunnable = Runnable { commitScrub() }
    private val ticker = object : Runnable {
        override fun run() {
            updateTime()
            player?.let { p -> if (p.duration > 0 && p.duration != C.TIME_UNSET) skip.tick(p.currentPosition, p.duration) }
            handler.postDelayed(this, 500)
        }
    }
    private val saver = object : Runnable {
        override fun run() { saveProgress(); handler.postDelayed(this, 10_000) }
    }

    /* ---------------- escolher o momento (◀ ▶) ---------------- */

    private var scrubTarget: Long? = null
    private var scrubForward = true
    private var scrubStartedAt = 0L
    private var scrubLastStep = 0L

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setContentView(R.layout.activity_player)
        playerView = findViewById(R.id.playerView)
        overlay = findViewById(R.id.overlay)
        titleView = findViewById(R.id.pTitle)
        subView = findViewById(R.id.pSub)
        pausedIcon = findViewById(R.id.pausedIcon)
        timeBar = findViewById(R.id.timeBar)
        remaining = findViewById(R.id.remaining)
        preview = findViewById(R.id.preview)
        previewImg = findViewById(R.id.previewImg)
        previewTime = findViewById(R.id.previewTime)
        btnPlay = findViewById(R.id.btnPlay)
        btnEpisodes = findViewById(R.id.btnEpisodes)
        btnNext = findViewById(R.id.btnNext)
        episodesPanel = findViewById(R.id.episodesPanel)
        episodesTitle = findViewById(R.id.episodesTitle)
        episodesList = findViewById(R.id.episodesList)

        val id = intent.getStringExtra("id") ?: run { finish(); return }
        initPlayer()

        // "Saltar intro" / "Próximo episódio" (marcas do painel)
        skip = SkipOverlay(this, findViewById<FrameLayout>(R.id.playerRoot), tv = true,
            onSeek = { ms -> player?.seekTo(ms) },
            onNext = { playNext() })
        lifecycleScope.launch { skip.loadConfig() }

        btnPlay.setOnClickListener { togglePlay() }
        findViewById<View>(R.id.btnBack10).setOnClickListener { jump(-10_000) }
        findViewById<View>(R.id.btnFwd10).setOnClickListener { jump(10_000) }
        findViewById<View>(R.id.btnSubs).setOnClickListener { subtitlesMenu() }
        btnEpisodes.setOnClickListener { openEpisodes() }
        btnNext.setOnClickListener { playNext() }
        timeBar.setOnClickListener { if (scrubTarget != null) commitScrub() else togglePlay() }
        // qualquer mudança de foco nos controlos adia o esconder
        listOf<View>(btnPlay, btnEpisodes, btnNext, timeBar, findViewById(R.id.btnBack10), findViewById(R.id.btnFwd10), findViewById(R.id.btnSubs))
            .forEach { v -> v.setOnFocusChangeListener { _, has -> if (has) bump() } }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                when {
                    episodesPanel.visibility == View.VISIBLE -> closeEpisodes()
                    scrubTarget != null -> cancelScrub()
                    overlay.visibility == View.VISIBLE && player?.isPlaying == true -> hideOverlay()
                    else -> finish()
                }
            }
        })

        load(id, intent.getBooleanExtra("resume", true))
    }

    private fun initPlayer() {
        val headers = Api.prefs.token?.let { mapOf("Authorization" to "Bearer $it") } ?: emptyMap()
        val http = OkHttpDataSource.Factory(Api.http)
            .setUserAgent("MOVIESFLIX-TV")
            .setDefaultRequestProperties(headers)
        // se um descodificador do aparelho falha a arrancar, tenta o seguinte (há boxes com o 1.º avariado)
        val renderers = DefaultRenderersFactory(this).setEnableDecoderFallback(true)
        val p = ExoPlayer.Builder(this, renderers)
            .setMediaSourceFactory(DefaultMediaSourceFactory(DefaultDataSource.Factory(this, http)))
            .build()
        p.trackSelectionParameters = p.trackSelectionParameters.buildUpon().setPreferredTextLanguage("pt").build()
        p.addListener(object : Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) {
                btnPlay.setImageResource(if (isPlaying) R.drawable.ic_p_pause else R.drawable.ic_p_play)
                pausedIcon.visibility = if (!isPlaying && p.playbackState == Player.STATE_READY) View.VISIBLE else View.GONE
                if (isPlaying) bump() else showOverlay(focusBar = false)
            }

            override fun onPlaybackStateChanged(state: Int) {
                if (state == Player.STATE_ENDED) onEnded()
            }

            override fun onPlayerError(error: PlaybackException) {
                // o som não descodifica neste aparelho → outra faixa de som (ou sem som) em vez de parar
                if (recoverAudio(error)) return
                // pergunta à API o motivo (ecrãs a mais, sessão terminada, corte do administrador…)
                lifecycleScope.launch {
                    try {
                        Api.play(mediaId)
                        toast(explainError(error))
                    } catch (e: Exception) {
                        fail(e)
                        finish()
                    }
                }
            }
        })
        playerView.player = p
        player = p
        applySubStyle()
    }

    private fun isDecoderError(e: PlaybackException) = e.errorCode in listOf(
        PlaybackException.ERROR_CODE_DECODING_FAILED, PlaybackException.ERROR_CODE_DECODER_INIT_FAILED,
        PlaybackException.ERROR_CODE_DECODER_QUERY_FAILED, PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED,
        PlaybackException.ERROR_CODE_DECODING_FORMAT_EXCEEDS_CAPABILITIES,
    )

    /** vídeo, som ou outro — pelo formato que o descodificador estava a tratar */
    private fun trackTypeOf(x: ExoPlaybackException): Int {
        val mime = x.rendererFormat?.sampleMimeType
        return when {
            MimeTypes.isAudio(mime) -> C.TRACK_TYPE_AUDIO
            MimeTypes.isVideo(mime) -> C.TRACK_TYPE_VIDEO
            else -> C.TRACK_TYPE_UNKNOWN
        }
    }

    private fun describe(f: Format?): String {
        if (f == null) return "formato desconhecido"
        val codec = (f.codecs ?: f.sampleMimeType ?: "?").substringBefore(',')
        return buildString {
            append(codec)
            if (f.width > 0 && f.height > 0) append(" ${f.width}×${f.height}")
            if (f.channelCount > 0) append(" ${f.channelCount} canais")
            if (f.bitrate > 0) append(" · ${f.bitrate / 1000} kb/s")
        }
    }

    private fun decoderName(e: PlaybackException): String? = when (val c = e.cause) {
        is MediaCodecDecoderException -> c.codecInfo?.name
        is MediaCodecRenderer.DecoderInitializationException -> c.codecInfo?.name ?: c.mimeType
        else -> null
    }

    /** mensagem que diz o que falhou: vídeo ou som, o formato e o descodificador deste aparelho */
    private fun explainError(e: PlaybackException): String {
        val x = e as? ExoPlaybackException
        if (!isDecoderError(e) || x == null || x.type != ExoPlaybackException.TYPE_RENDERER) {
            return "Não foi possível reproduzir (${e.errorCodeName})"
        }
        val what = when (trackTypeOf(x)) { C.TRACK_TYPE_VIDEO -> "o vídeo"; C.TRACK_TYPE_AUDIO -> "o som"; else -> "este ficheiro" }
        val dec = decoderName(e)?.let { " · descodificador $it" } ?: ""
        return "Este aparelho não consegue reproduzir $what (${describe(x.rendererFormat)})$dec. " +
            "Pede ao administrador para converter este título."
    }

    /** som que não descodifica: passa para outra faixa de som; se não houver, continua sem som */
    private fun recoverAudio(e: PlaybackException): Boolean {
        val x = e as? ExoPlaybackException ?: return false
        if (!isDecoderError(e) || x.type != ExoPlaybackException.TYPE_RENDERER || trackTypeOf(x) != C.TRACK_TYPE_AUDIO) return false
        val p = player ?: return false
        val bad = x.rendererFormat
        badAudio += (bad?.id ?: bad?.sampleMimeType ?: "?")
        val pos = p.currentPosition
        val params = p.trackSelectionParameters.buildUpon()
        var picked: Format? = null
        loop@ for (g in p.currentTracks.groups) {
            if (g.type != C.TRACK_TYPE_AUDIO) continue
            for (i in 0 until g.length) {
                val f = g.getTrackFormat(i)
                if ((f.id ?: f.sampleMimeType ?: "?") in badAudio || !g.isTrackSupported(i)) continue
                params.setOverrideForType(TrackSelectionOverride(g.mediaTrackGroup, i))
                picked = f
                break@loop
            }
        }
        if (picked == null) {
            if (p.trackSelectionParameters.disabledTrackTypes.contains(C.TRACK_TYPE_AUDIO)) return false
            params.setTrackTypeDisabled(C.TRACK_TYPE_AUDIO, true)
            toast("Este aparelho não consegue descodificar o som (${describe(bad)}). A continuar sem som — pede ao administrador para converter este título.")
        } else {
            toast("O som ${describe(bad)} não funciona neste aparelho — a usar ${describe(picked)}.")
        }
        p.trackSelectionParameters = params.build()
        p.seekTo(pos)
        p.prepare()
        p.play()
        return true
    }

    private fun load(id: String, resume: Boolean) = lifecycleScope.launch {
        if (mediaId.isNotBlank() && mediaId != id) Api.stop(mediaId)
        mediaId = id
        // título novo: volta a experimentar o som normal
        badAudio.clear()
        player?.let {
            it.trackSelectionParameters = it.trackSelectionParameters.buildUpon()
                .setTrackTypeDisabled(C.TRACK_TYPE_AUDIO, false).clearOverridesOfType(C.TRACK_TYPE_AUDIO).build()
        }
        nextId = null
        thumbs = null
        btnNext.visibility = View.GONE
        closeEpisodes()
        val m = try {
            Api.obj("/media/${Api.enc(id)}?lite=1")
        } catch (e: Exception) {
            fail(e); finish(); return@launch
        }
        val isSeries = m.s("type") == "series"
        skip.reset(m, null)
        seriesKey = if (isSeries) m.s("series_key") ?: m.s("name") else null
        seasonNumber = m.n("season")
        titleView.text = m.s("name") ?: ""
        subView.text = if (isSeries) "T${m.n("season")}:E${m.n("episode")}" + (episodeNames[m.n("season") to m.n("episode")]?.let { "  ·  $it" } ?: "")
        else listOfNotNull(m.s("year"), m.s("genre")?.split(',')?.firstOrNull()?.trim()).joinToString("  ·  ")
        btnEpisodes.visibility = if (isSeries) View.VISIBLE else View.GONE

        var startMs = 0L
        if (resume && Api.prefs.loggedIn) {
            try {
                val pr = Api.obj("/me/progress/${Api.enc(id)}")
                val pos = pr.n("position"); val dur = pr.n("duration")
                if (pos > 20 && (dur == 0 || pos < dur * 0.93)) startMs = pos * 1000L
            } catch (_: Exception) { }
        }

        // reserva o ecrã + link do vídeo (protegido, se estiver ligado no servidor)
        val q = try { Api.play(id) } catch (e: Exception) { fail(e); finish(); return@launch }
        val item = MediaItem.Builder().setUri(Api.streamUrl(id, q))
        if (m.bool("has_subtitle")) {
            item.setSubtitleConfigurations(
                listOf(
                    MediaItem.SubtitleConfiguration.Builder(Uri.parse(Api.subtitleUrl(id, q)))
                        .setMimeType(MimeTypes.TEXT_VTT)
                        .setLanguage("pt")
                        .setLabel("Português")
                        .setSelectionFlags(C.SELECTION_FLAG_DEFAULT)
                        .build()
                )
            )
        }
        player?.apply {
            setMediaItem(item.build(), startMs)
            prepare()
            playWhenReady = true
        }
        applySubStyle()
        showOverlay(focusBar = false)
        Api.fire("/media/${Api.enc(id)}/hit", "POST")
        launch { thumbs = Thumbs.load(id, q) }
        if (isSeries) loadSeries(m)
    }

    /** episódios da temporada (para a lista e o "Próximo episódio") + nomes do IMDb */
    private suspend fun loadSeries(m: JSONObject) {
        try {
            val key = seriesKey ?: return
            val s = Api.obj("/series/${Api.enc(key)}")
            val seasons = s.optJSONArray("seasons")?.objects() ?: emptyList()
            val all = seasons.flatMap { it.optJSONArray("episodes")?.objects() ?: emptyList() }
            seasonEpisodes = seasons.firstOrNull { it.n("season") == seasonNumber }?.optJSONArray("episodes")?.objects() ?: emptyList()
            val idx = all.indexOfFirst { it.s("id") == mediaId }
            if (idx >= 0 && idx + 1 < all.size) {
                val n = all[idx + 1]
                nextId = n.s("id")
                nextLabel = "T${n.n("season")}:E${n.n("episode")}"
                skip.setNext(nextLabel)
                // o botão "Próximo episódio" só aparece nos últimos minutos (ver updateTime)
            }
            if (episodeNames.isEmpty()) s.s("imdbid")?.let { imdb ->
                val d = Api.obj("/title/${Api.enc(imdb)}?type=series")
                episodeNames = (d.optJSONArray("episodes")?.objects() ?: emptyList()).mapNotNull { e ->
                    val t = e.s("title")?.takeUnless { Regex("^(Episode|Episódio) #?\\d", RegexOption.IGNORE_CASE).containsMatchIn(it) } ?: return@mapNotNull null
                    (e.n("season") to e.n("episode")) to t
                }.toMap()
                episodeNames[m.n("season") to m.n("episode")]?.let { subView.text = "T${m.n("season")}:E${m.n("episode")}  ·  $it" }
            }
        } catch (_: Exception) { }
    }

    /* ---------------- controlos ---------------- */

    private fun showOverlay(focusBar: Boolean) {
        val wasHidden = overlay.visibility != View.VISIBLE
        overlay.visibility = View.VISIBLE
        if (wasHidden || focusBar) {
            if (focusBar) timeBar.requestFocus() else if (currentFocus == null || wasHidden) btnPlay.requestFocus()
        }
        updateTime()
        bump()
    }

    private fun hideOverlay() {
        overlay.visibility = View.GONE
        preview.visibility = View.INVISIBLE
        handler.removeCallbacks(hideRunnable)
    }

    private fun bump() {
        handler.removeCallbacks(hideRunnable)
        handler.postDelayed(hideRunnable, HIDE_MS)
    }

    private fun togglePlay() {
        val p = player ?: return
        if (p.isPlaying) p.pause() else {
            if (p.playbackState == Player.STATE_ENDED) p.seekTo(0)
            p.play()
        }
        bump()
    }

    private fun jump(ms: Long) {
        val p = player ?: return
        val dur = p.duration.takeIf { it > 0 && it != C.TIME_UNSET } ?: Long.MAX_VALUE
        p.seekTo((p.currentPosition + ms).coerceIn(0, (dur - 1_000).coerceAtLeast(0)))
        updateTime()
        bump()
    }

    private fun scrubPress(forward: Boolean, repeat: Int) {
        val p = player ?: return
        val dur = p.duration.takeIf { it > 0 && it != C.TIME_UNSET } ?: return
        val now = SystemClock.uptimeMillis()
        if (scrubTarget == null || repeat == 0 || forward != scrubForward) {
            if (scrubTarget == null) scrubTarget = p.currentPosition
            scrubForward = forward
            scrubStartedAt = now
            scrubLastStep = 0L
        }
        if (scrubLastStep != 0L && now - scrubLastStep < SEEK_REPEAT_MS) return
        scrubLastStep = now
        // a manter carregado o passo vai aumentando: 10 → 20 → 30 → 60 s
        val held = now - scrubStartedAt
        val step = when {
            held < 1_200 -> SEEK_FIRST_MS
            held < 2_500 -> 20_000L
            held < 4_500 -> 30_000L
            else -> 60_000L
        }
        val t = (scrubTarget ?: 0L) + if (forward) step else -step
        scrubTarget = t.coerceIn(0L, (dur - 1_000).coerceAtLeast(0L))
        if (overlay.visibility != View.VISIBLE) showOverlay(focusBar = true) else if (!timeBar.isFocused) timeBar.requestFocus()
        timeBar.scrub = scrubTarget
        showPreview(scrubTarget!!)
        handler.removeCallbacks(commitRunnable)
        handler.postDelayed(commitRunnable, COMMIT_MS)
        bump()
    }

    private fun showPreview(ms: Long) {
        val img = thumbs?.at(ms)
        previewImg.visibility = if (img != null) View.VISIBLE else View.GONE
        if (img != null) previewImg.setImageBitmap(img)
        previewTime.text = fmt(ms / 1000)
        preview.visibility = View.VISIBLE
        preview.post {
            val lane = preview.parent as View
            val x = timeBar.left + timeBar.xOf(ms) - preview.width / 2f
            preview.translationX = x.coerceIn(0f, (lane.width - preview.width).toFloat().coerceAtLeast(0f))
        }
    }

    private fun commitScrub() {
        val t = scrubTarget ?: return
        player?.seekTo(t)
        scrubTarget = null
        timeBar.scrub = null
        handler.postDelayed({ if (scrubTarget == null) preview.visibility = View.INVISIBLE }, 600)
        updateTime()
        bump()
    }

    private fun cancelScrub() {
        handler.removeCallbacks(commitRunnable)
        scrubTarget = null
        timeBar.scrub = null
        preview.visibility = View.INVISIBLE
        bump()
    }

    private fun updateTime() {
        val p = player ?: return
        val dur = p.duration
        if (dur <= 0 || dur == C.TIME_UNSET) return
        timeBar.duration = dur
        timeBar.position = p.currentPosition
        timeBar.buffered = p.bufferedPosition
        val shown = scrubTarget ?: p.currentPosition
        remaining.text = "-" + fmt(((dur - shown) / 1000).coerceAtLeast(0))
        // "Próximo episódio" só nos últimos 3 minutos (antes era logo desde o início)
        val showNext = nextId != null && dur > 0 && dur - shown <= 3 * 60_000
        if (showNext != (btnNext.visibility == View.VISIBLE)) btnNext.visibility = if (showNext) View.VISIBLE else View.GONE
    }

    private fun fmt(totalSec: Long): String {
        val h = totalSec / 3600
        val m = (totalSec % 3600) / 60
        val s = totalSec % 60
        return if (h > 0) "%d:%02d:%02d".format(h, m, s) else "%d:%02d".format(m, s)
    }

    /* ---------------- episódios ---------------- */

    private fun openEpisodes() {
        if (seasonEpisodes.isEmpty()) { toast("A carregar os episódios…"); return }
        episodesTitle.text = if (seasonNumber == 0) "Extras" else "Temporada $seasonNumber"
        episodesList.removeAllViews()
        var current: View? = null
        seasonEpisodes.forEach { e ->
            val epId = e.s("id") ?: return@forEach
            val num = e.n("episode")
            val name = episodeNames[e.n("season") to num]
            val row = TextView(this).apply {
                text = "$num.  " + (name ?: "Episódio $num")
                textSize = 18f
                setPadding(dp(16), dp(14), dp(16), dp(14))
                isFocusable = true
                isClickable = true
                isSelected = epId == mediaId
                setBackgroundResource(R.drawable.episode_row)
                setTextColor(android.content.res.ColorStateList(
                    arrayOf(intArrayOf(android.R.attr.state_focused), intArrayOf()),
                    intArrayOf(0xFF000000.toInt(), 0xFFFFFFFF.toInt()),
                ))
                setOnClickListener {
                    closeEpisodes()
                    if (epId != mediaId) { saveProgress(); load(epId, resume = true) }
                }
            }
            episodesList.addView(row, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(4) })
            if (epId == mediaId) current = row
        }
        episodesPanel.visibility = View.VISIBLE
        (current ?: episodesList.getChildAt(0))?.requestFocus()
        handler.removeCallbacks(hideRunnable)
    }

    private fun closeEpisodes() {
        if (!::episodesPanel.isInitialized || episodesPanel.visibility != View.VISIBLE) return
        episodesPanel.visibility = View.GONE
        if (overlay.visibility == View.VISIBLE) btnEpisodes.requestFocus()
        bump()
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    /* ---------------- legendas ---------------- */

    private fun subtitlesMenu() {
        handler.removeCallbacks(hideRunnable)
        val on = SubStyle.enabled(this)
        AlertDialog.Builder(this)
            .setTitle("Legendas")
            .setItems(arrayOf(if (on) "✓  Ligadas" else "    Ligadas", if (!on) "✓  Desligadas" else "    Desligadas", "Aspeto das legendas…")) { _, i ->
                when (i) {
                    0, 1 -> { SubStyle.setEnabled(this, i == 0); applySubStyle() }
                    2 -> SubtitleSettingsActivity.open(this)
                }
                bump()
            }
            .setOnDismissListener { bump() }
            .show()
    }

    /** estilo e ligar/desligar das legendas, tal como escolhido em "Aspeto das legendas" */
    private fun applySubStyle() {
        SubStyle.apply(playerView.subtitleView, this)
        val p = player ?: return
        p.trackSelectionParameters = p.trackSelectionParameters.buildUpon()
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, !SubStyle.enabled(this))
            .build()
    }

    /* ---------------- fim / próximo ---------------- */

    private fun playNext() {
        val n = nextId ?: return
        saveProgress()
        load(n, resume = false)
    }

    private fun onEnded() {
        saveProgress()
        if (nextId != null) {
            toast("A seguir: $nextLabel")
            playNext()
        } else finish()
    }

    private fun saveProgress() {
        val p = player ?: return
        if (!Api.prefs.loggedIn || mediaId.isBlank()) return
        val dur = p.duration
        if (dur <= 0 || dur == C.TIME_UNSET) return
        val body = JSONObject().put("position", p.currentPosition / 1000).put("duration", dur / 1000)
        Api.fire("/me/progress/${Api.enc(mediaId)}", "PUT", body)
    }

    /* ---------------- comando ---------------- */

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val code = event.keyCode
        if (code == KeyEvent.KEYCODE_BACK) return super.dispatchKeyEvent(event)
        val down = event.action == KeyEvent.ACTION_DOWN
        val overlayShown = overlay.visibility == View.VISIBLE
        val panelShown = episodesPanel.visibility == View.VISIBLE

        if (panelShown) {
            if (down) handler.removeCallbacks(hideRunnable)
            return super.dispatchKeyEvent(event)
        }

        // "Saltar intro" / "Próximo episódio" à vista com os controlos escondidos: OK carrega
        if (!overlayShown && ::skip.isInitialized && skip.handleKey(event)) return true

        when (code) {
            KeyEvent.KEYCODE_MENU, KeyEvent.KEYCODE_CAPTIONS -> {
                if (down) SubtitleSettingsActivity.open(this)
                return true
            }
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_MEDIA_PLAY, KeyEvent.KEYCODE_MEDIA_PAUSE -> {
                if (down) {
                    when (code) {
                        KeyEvent.KEYCODE_MEDIA_PLAY -> player?.play()
                        KeyEvent.KEYCODE_MEDIA_PAUSE -> player?.pause()
                        else -> togglePlay()
                    }
                    showOverlay(focusBar = false)
                }
                return true
            }
            KeyEvent.KEYCODE_MEDIA_NEXT -> { if (down) playNext(); return true }
            KeyEvent.KEYCODE_MEDIA_FAST_FORWARD, KeyEvent.KEYCODE_MEDIA_REWIND -> {
                if (down) scrubPress(code == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD, event.repeatCount)
                return true
            }
        }

        if (!overlayShown) {
            when (code) {
                KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> {
                    if (down && event.repeatCount == 0) { togglePlay(); showOverlay(focusBar = false) }
                    return true
                }
                KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT -> {
                    if (down) scrubPress(code == KeyEvent.KEYCODE_DPAD_RIGHT, event.repeatCount)
                    return true
                }
                KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN -> {
                    if (down) showOverlay(focusBar = code == KeyEvent.KEYCODE_DPAD_UP)
                    return true
                }
            }
            return super.dispatchKeyEvent(event)
        }

        // controlos à vista
        if (down) bump()
        if (timeBar.isFocused && (code == KeyEvent.KEYCODE_DPAD_LEFT || code == KeyEvent.KEYCODE_DPAD_RIGHT)) {
            if (down) scrubPress(code == KeyEvent.KEYCODE_DPAD_RIGHT, event.repeatCount)
            return true
        }
        if (timeBar.isFocused && code == KeyEvent.KEYCODE_DPAD_UP) return true
        return super.dispatchKeyEvent(event)
    }

    override fun onStart() {
        super.onStart()
        if (player != null) applySubStyle()
        handler.postDelayed(saver, 10_000)
        handler.post(ticker)
    }

    override fun onStop() {
        handler.removeCallbacks(saver)
        handler.removeCallbacks(ticker)
        saveProgress()
        player?.pause()
        super.onStop()
    }

    override fun onDestroy() {
        Api.stop(mediaId)
        handler.removeCallbacksAndMessages(null)
        player?.release()
        player = null
        super.onDestroy()
    }
}
