package pt.moviesflix.app

import android.annotation.SuppressLint
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.SeekBar
import android.widget.TextView
import androidx.annotation.OptIn
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.lifecycleScope
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import kotlinx.coroutines.launch
import org.json.JSONObject
import pt.moviesflix.core.*

/** Player em ecrã inteiro com controlos próprios (toque, duplo toque para ±10 s, velocidade, legendas, próximo episódio) */
@OptIn(UnstableApi::class)
class PlayerActivity : AppCompatActivity() {

    private lateinit var playerView: PlayerView
    private lateinit var controls: View
    private lateinit var title: TextView
    private lateinit var playPause: ImageView
    private lateinit var seek: SeekBar
    private lateinit var remaining: TextView
    private lateinit var seekHint: TextView
    private lateinit var speedLabel: TextView
    private lateinit var btnSubs: View
    private lateinit var subsLabel: TextView
    private lateinit var btnNext: View
    private var player: ExoPlayer? = null
    private lateinit var skip: SkipOverlay

    private var mediaId = ""
    private var nextId: String? = null
    private var nextLabel: String? = null
    private var hasSubs = false
    private var subsOn = true // lido das preferências em onCreate
    private var userSeeking = false
    private val speeds = floatArrayOf(0.5f, 0.75f, 1f, 1.25f, 1.5f)
    private var speedIdx = 2

    private val handler = Handler(Looper.getMainLooper())
    private val hideControls = Runnable { if (player?.isPlaying == true && !userSeeking) setControls(false) }
    private val hideHint = Runnable { seekHint.visibility = View.GONE }
    private val ticker = object : Runnable {
        override fun run() { updateTime(); handler.postDelayed(this, 500) }
    }
    private val saver = object : Runnable {
        override fun run() { saveProgress(); handler.postDelayed(this, 10_000) }
    }

    @SuppressLint("ClickableViewAccessibility")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        if (Build.VERSION.SDK_INT >= 28) {
            window.attributes = window.attributes.apply { layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES }
        }
        setContentView(R.layout.activity_player)
        immersive()

        playerView = findViewById(R.id.playerView)
        controls = findViewById(R.id.controls)
        title = findViewById(R.id.pTitle)
        playPause = findViewById(R.id.btnPlayPause)
        seek = findViewById(R.id.seek)
        remaining = findViewById(R.id.remaining)
        seekHint = findViewById(R.id.seekHint)
        speedLabel = findViewById(R.id.speedLabel)
        btnSubs = findViewById(R.id.btnSubs)
        subsLabel = findViewById(R.id.subsLabel)
        btnNext = findViewById(R.id.btnNext)

        val id = intent.getStringExtra("id") ?: run { finish(); return }
        initPlayer()
        // "Saltar intro" / "Próximo episódio" (marcas do painel)
        skip = SkipOverlay(this, playerView.parent as FrameLayout, tv = false,
            onSeek = { ms -> player?.seekTo(ms) },
            onNext = { nextId?.let { saveProgress(); load(it, resume = false) } })
        lifecycleScope.launch { skip.loadConfig() }

        // toque simples mostra os controlos; duplo toque à esquerda/direita recua/avança 10 s
        val gestures = GestureDetector(this, object : GestureDetector.SimpleOnGestureListener() {
            override fun onDown(e: MotionEvent) = true
            override fun onSingleTapConfirmed(e: MotionEvent): Boolean { setControls(controls.visibility != View.VISIBLE); return true }
            override fun onDoubleTap(e: MotionEvent): Boolean {
                val forward = e.x > playerView.width / 2f
                seekBy(if (forward) 10_000 else -10_000)
                return true
            }
        })
        findViewById<View>(R.id.touchLayer).setOnTouchListener { _, e -> gestures.onTouchEvent(e) }
        controls.setOnTouchListener { _, e -> gestures.onTouchEvent(e) }

        findViewById<View>(R.id.btnBack).setOnClickListener { finish() }
        playPause.setOnClickListener {
            player?.let { p -> if (p.isPlaying) p.pause() else { if (p.playbackState == Player.STATE_ENDED) p.seekTo(0); p.play() } }
            bumpControls()
        }
        findViewById<View>(R.id.btnRew).setOnClickListener { seekBy(-10_000) }
        findViewById<View>(R.id.btnFwd).setOnClickListener { seekBy(10_000) }
        findViewById<View>(R.id.btnSpeed).setOnClickListener {
            speedIdx = (speedIdx + 1) % speeds.size
            player?.setPlaybackSpeed(speeds[speedIdx])
            val s = speeds[speedIdx]
            speedLabel.text = "Velocidade (${if (s % 1f == 0f) s.toInt().toString() else s.toString().replace('.', ',')}x)"
            bumpControls()
        }
        btnSubs.setOnClickListener {
            // menu: ligar/desligar e aspeto das legendas (tamanho, cor, fundo, contorno, letra, posição)
            handler.removeCallbacks(hideControls)
            GlassMenu.show(this, listOf("Legendas ligadas", "Legendas desligadas", "Aspeto das legendas…"), if (subsOn) 0 else 1) { i ->
                when (i) {
                    0, 1 -> { subsOn = i == 0; SubStyle.setEnabled(this, subsOn); applySubs() }
                    2 -> SubtitleSettingsActivity.open(this)
                }
                bumpControls()
            }
        }
        btnNext.setOnClickListener { nextId?.let { saveProgress(); load(it, resume = false) } }

        seek.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(sb: SeekBar, progress: Int, fromUser: Boolean) {
                if (fromUser) {
                    remaining.text = fmt(((player?.duration ?: 0L) / 1000 - progress).coerceAtLeast(0))
                    showSeekPreview(sb, progress)
                }
            }
            override fun onStartTrackingTouch(sb: SeekBar) { userSeeking = true; handler.removeCallbacks(hideControls); showSeekPreview(sb, sb.progress) }
            override fun onStopTrackingTouch(sb: SeekBar) {
                findViewById<View>(R.id.seekPreview).visibility = View.INVISIBLE
                userSeeking = false
                player?.seekTo(sb.progress * 1000L)
                bumpControls()
            }
        })

        load(id, intent.getBooleanExtra("resume", true))
    }

    private var thumbs: Thumbs? = null

    /** miniatura e tempo por cima do dedo ao arrastar a barra */
    private fun showSeekPreview(sb: SeekBar, progress: Int) {
        val box = findViewById<View>(R.id.seekPreview)
        val img = findViewById<ImageView>(R.id.seekPreviewImg)
        val bmp = thumbs?.at(progress * 1000L)
        img.visibility = if (bmp != null) View.VISIBLE else View.GONE
        if (bmp != null) img.setImageBitmap(bmp)
        findViewById<TextView>(R.id.seekPreviewTime).text = fmt(progress.toLong())
        box.visibility = View.VISIBLE
        box.post {
            val parent = box.parent as View
            val sbLoc = IntArray(2); sb.getLocationInWindow(sbLoc)
            val pLoc = IntArray(2); parent.getLocationInWindow(pLoc)
            val frac = if (sb.max > 0) progress.toFloat() / sb.max else 0f
            val x = sbLoc[0] - pLoc[0] + sb.paddingLeft + frac * (sb.width - sb.paddingLeft - sb.paddingRight) - box.width / 2f
            box.translationX = x.coerceIn(0f, (parent.width - box.width).toFloat().coerceAtLeast(0f))
            box.translationY = (sbLoc[1] - pLoc[1] - box.height - dp(6)).toFloat()
        }
    }

    private fun immersive() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) immersive()
    }

    private fun initPlayer() {
        val headers = Api.prefs.token?.let { mapOf("Authorization" to "Bearer $it") } ?: emptyMap()
        val http = OkHttpDataSource.Factory(Api.http)
            .setUserAgent("MOVIESFLIX-Android")
            .setDefaultRequestProperties(headers)
        val p = ExoPlayer.Builder(this)
            .setMediaSourceFactory(DefaultMediaSourceFactory(DefaultDataSource.Factory(this, http)))
            .build()
        p.trackSelectionParameters = p.trackSelectionParameters.buildUpon().setPreferredTextLanguage("pt").build()
        p.addListener(object : Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) {
                playPause.setImageResource(if (isPlaying) R.drawable.ic_pause else R.drawable.ic_play)
                if (isPlaying) bumpControls() else { handler.removeCallbacks(hideControls); setControls(true) }
            }

            override fun onPlaybackStateChanged(state: Int) {
                if (state == Player.STATE_ENDED) onEnded()
            }

            override fun onPlayerError(error: PlaybackException) {
                // pergunta à API o motivo (ecrãs a mais, sessão terminada, corte do administrador…)
                lifecycleScope.launch {
                    try {
                        Api.play(mediaId)
                        toast("Não foi possível reproduzir (${error.errorCodeName})")
                    } catch (e: Exception) {
                        fail(e)
                        finish()
                    }
                }
            }
        })
        playerView.player = p
        subsOn = SubStyle.enabled(this)
        SubStyle.apply(playerView.subtitleView, this)
        player = p
    }

    private fun load(id: String, resume: Boolean) = lifecycleScope.launch {
        if (mediaId.isNotBlank() && mediaId != id) Api.stop(mediaId)
        mediaId = id
        nextId = null
        btnNext.visibility = View.GONE
        val m = try {
            Api.obj("/media/${Api.enc(id)}?lite=1")
        } catch (e: Exception) {
            fail(e); finish(); return@launch
        }
        val isSeries = m.s("type") == "series"
        skip.reset(m, null)
        title.text = if (isSeries) "${m.s("name") ?: ""}  T${m.n("season")}:E${m.n("episode")}" else (m.s("name") ?: "")

        var startMs = 0L
        if (resume) {
            val (pos, dur) = Resume.progress(id)
            if (Resume.started(pos, dur)) startMs = pos * 1000L
        }

        // reserva o ecrã + link do vídeo (protegido, se estiver ligado no servidor)
        val q = try { Api.play(id) } catch (e: Exception) { fail(e); finish(); return@launch }
        thumbs = null
        launch { thumbs = Thumbs.load(id, q) }

        hasSubs = m.bool("has_subtitle")
        btnSubs.alpha = if (hasSubs) 1f else 0.4f
        btnSubs.isEnabled = hasSubs
        val item = MediaItem.Builder().setUri(Api.streamUrl(id, q))
        if (hasSubs) {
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
        applySubs()
        Api.fire("/media/${Api.enc(id)}/hit", "POST")
        setControls(true)
        if (isSeries) findNext(m)
    }

    private suspend fun findNext(m: JSONObject) {
        try {
            val key = m.s("series_key") ?: m.s("name") ?: return
            val all = Resume.series(key).all
            val idx = all.indexOfFirst { it.s("id") == mediaId }
            if (idx >= 0 && idx + 1 < all.size) {
                val n = all[idx + 1]
                nextId = n.s("id")
                nextLabel = "T${n.n("season")}:E${n.n("episode")}"
                btnNext.visibility = View.VISIBLE
                skip.setNext(nextLabel)
            }
        } catch (_: Exception) { }
    }

    private fun applySubs() {
        val p = player ?: return
        p.trackSelectionParameters = p.trackSelectionParameters.buildUpon()
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, !(hasSubs && subsOn))
            .build()
        subsLabel.text = if (hasSubs && subsOn) "Legendas: Sim" else "Legendas: Não"
    }

    private fun seekBy(ms: Long) {
        val p = player ?: return
        val dur = p.duration.takeIf { it > 0 } ?: Long.MAX_VALUE
        p.seekTo((p.currentPosition + ms).coerceIn(0, dur))
        seekHint.text = if (ms > 0) "10 s  ›" else "‹  10 s"
        seekHint.visibility = View.VISIBLE
        handler.removeCallbacks(hideHint)
        handler.postDelayed(hideHint, 700)
        updateTime()
        if (controls.visibility == View.VISIBLE) bumpControls()
    }

    private fun setControls(show: Boolean) {
        controls.visibility = if (show) View.VISIBLE else View.GONE
        if (show) bumpControls()
    }

    private fun bumpControls() {
        handler.removeCallbacks(hideControls)
        handler.postDelayed(hideControls, 4000)
    }

    private fun updateTime() {
        val p = player ?: return
        val dur = p.duration
        if (dur <= 0 || dur == C.TIME_UNSET) return
        if (::skip.isInitialized) skip.tick(p.currentPosition, dur)
        if (!userSeeking) {
            seek.max = (dur / 1000).toInt()
            seek.progress = (p.currentPosition / 1000).toInt()
            seek.secondaryProgress = (p.bufferedPosition / 1000).toInt()
            remaining.text = fmt(((dur - p.currentPosition) / 1000).coerceAtLeast(0))
        }
    }

    private fun fmt(totalSec: Long): String {
        val h = totalSec / 3600
        val m = (totalSec % 3600) / 60
        val s = totalSec % 60
        return if (h > 0) "%d:%02d:%02d".format(h, m, s) else "%d:%02d".format(m, s)
    }

    private fun onEnded() {
        saveProgress()
        val next = nextId
        if (next != null) {
            toast("A seguir: $nextLabel")
            load(next, resume = false)
        } else finish()
    }

    private fun saveProgress() {
        val p = player ?: return
        if (!Api.prefs.loggedIn || mediaId.isBlank()) return
        val dur = p.duration
        if (dur <= 0 || dur == C.TIME_UNSET) return
        Api.fire("/me/progress/${Api.enc(mediaId)}", "PUT", JSONObject().put("position", p.currentPosition / 1000).put("duration", dur / 1000))
    }

    override fun onStart() {
        super.onStart()
        // volta do ecrã "Aspeto das legendas" com o estilo novo
        if (::playerView.isInitialized) {
            SubStyle.apply(playerView.subtitleView, this)
            if (player != null && subsOn != SubStyle.enabled(this)) { subsOn = SubStyle.enabled(this); applySubs() }
        }
        handler.post(ticker)
        handler.postDelayed(saver, 10_000)
    }

    override fun onStop() {
        handler.removeCallbacks(ticker)
        handler.removeCallbacks(saver)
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
