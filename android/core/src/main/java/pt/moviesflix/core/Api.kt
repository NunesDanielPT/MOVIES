package pt.moviesflix.core

import android.content.Context
import android.net.Uri
import android.os.Build
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/** errorCode = código devolvido pela API (ex.: too_many_streams, device_limit); pending = dispositivo à espera de aprovação */
class ApiException(val code: Int, message: String, val errorCode: String? = null, val pending: Boolean = false) : Exception(message)

/** Preferências guardadas no aparelho: servidor, sessão e nome do utilizador */
class Prefs(ctx: Context) {
    private val sp = ctx.getSharedPreferences("moviesflix", Context.MODE_PRIVATE)

    var server: String
        get() = sp.getString("server", "") ?: ""
        set(v) { sp.edit().putString("server", v).apply() }

    var token: String?
        get() = sp.getString("token", null)
        set(v) { sp.edit().apply { if (v == null) remove("token") else putString("token", v) }.apply() }

    var userName: String?
        get() = sp.getString("user", null)
        set(v) { sp.edit().apply { if (v == null) remove("user") else putString("user", v) }.apply() }

    var userColor: String?
        get() = sp.getString("user_color", null)
        set(v) { sp.edit().apply { if (v == null) remove("user_color") else putString("user_color", v) }.apply() }

    var userId: String?
        get() = sp.getString("user_id", null)
        set(v) { sp.edit().apply { if (v == null) remove("user_id") else putString("user_id", v) }.apply() }

    /** versão da fotografia de perfil (null = sem fotografia) */
    var avatarV: Long?
        get() = sp.getLong("avatar_v", 0L).takeIf { it > 0 }
        set(v) { sp.edit().apply { if (v == null) remove("avatar_v") else putLong("avatar_v", v) }.apply() }

    val loggedIn: Boolean get() = !token.isNullOrBlank()

    /** perfil escolhido em "Quem está a ver?" (null = o principal, a própria conta) */
    var profileId: String?
        get() = sp.getString("profile_id", null)
        set(v) { sp.edit().apply { if (v == null) remove("profile_id") else putString("profile_id", v) }.apply() }
    var profileName: String?
        get() = sp.getString("profile_name", null)
        set(v) { sp.edit().apply { if (v == null) remove("profile_name") else putString("profile_name", v) }.apply() }
    var profileColor: String?
        get() = sp.getString("profile_color", null)
        set(v) { sp.edit().apply { if (v == null) remove("profile_color") else putString("profile_color", v) }.apply() }
    var profileIcon: String?
        get() = sp.getString("profile_icon", null)
        set(v) { sp.edit().apply { if (v == null) remove("profile_icon") else putString("profile_icon", v) }.apply() }

    /** nome a mostrar: o do perfil escolhido, senão o da conta */
    val viewerName: String? get() = profileName ?: userName

    /** identificador fixo deste aparelho (aparece em "Dispositivos" no painel) */
    val deviceId: String
        get() {
            val cur = sp.getString("device_id", null)
            if (!cur.isNullOrBlank()) return cur
            val id = "a-" + java.util.UUID.randomUUID().toString()
            sp.edit().putString("device_id", id).apply()
            return id
        }
}

/** Cliente da API do MOVIESFLIX (as mesmas rotas que o site usa) */
object Api {
    lateinit var prefs: Prefs

    private val JSON = "application/json; charset=utf-8".toMediaType()

    lateinit var http: OkHttpClient

    /** chamar no arranque da app */
    fun init(ctx: Context) {
        Tls.install()
        prefs = Prefs(ctx.applicationContext)
        http = Tls.client(ctx.applicationContext)
    }

    /** para pedidos "dispara e esquece" (progresso, visualizações) que não devem morrer com o ecrã */
    val background = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    /** "api.dominio.pt", "192.168.1.10:4000" ou "https://site.pt" → URL base terminado em /api */
    fun normalize(raw: String): String {
        var u = raw.trim().trimEnd('/')
        if (u.isEmpty()) return ""
        if (!u.startsWith("http://", true) && !u.startsWith("https://", true)) {
            val host = u.substringBefore('/')
            val looksLocal = host.contains(':') || Regex("^\\d{1,3}(\\.\\d{1,3}){3}$").matches(host) || host == "localhost"
            u = (if (looksLocal) "http://" else "https://") + u
        }
        if (!u.endsWith("/api")) u += "/api"
        return u
    }

    fun base(): String = normalize(prefs.server)

    fun enc(s: String): String = Uri.encode(s)

    private fun tq(): String = prefs.token?.let { "?t=" + Uri.encode(it) } ?: ""

    /** q = "st=…" devolvido por /api/play (links protegidos); sem isso usa o ?t= de sempre */
    private fun mq(q: String?): String = if (!q.isNullOrBlank()) "?$q" else tq()

    fun imageUrl(id: String?): String? = id?.let { "${base()}/media/${enc(it)}/image${tq()}" }
    fun streamUrl(id: String, q: String? = null): String = "${base()}/media/${enc(id)}/stream${mq(q)}"
    /** fotografia de perfil do utilizador com sessão (null se não tiver) */
    fun avatarUrl(): String? {
        val id = prefs.userId ?: return null
        val v = prefs.avatarV ?: return null
        return "${base()}/users/${enc(id)}/avatar?v=$v"
    }

    /** guarda o que interessa de /auth/me ou da resposta ao mudar o perfil */
    fun rememberUser(u: JSONObject?) {
        u ?: return
        u.s("id")?.let { prefs.userId = it }
        u.s("display_name")?.let { prefs.userName = it }
        u.s("color")?.let { prefs.userColor = it }
        prefs.avatarV = if (u.has("avatar_v") && !u.isNull("avatar_v")) u.optLong("avatar_v").takeIf { it > 0 } else null
    }

    /** miniaturas da barra de tempo (sprite gerada pelo servidor) */
    fun thumbsUrl(id: String, q: String? = null): String = "${base()}/media/${enc(id)}/thumbs.jpg${mq(q)}"

    fun subtitleUrl(id: String, q: String? = null): String = "${base()}/media/${enc(id)}/subtitle.vtt${mq(q)}"

    /** dados do aparelho enviados no login (kind = "android" ou "tv") */
    fun deviceJson(kind: String): JSONObject {
        val man = (Build.MANUFACTURER ?: "").trim().replaceFirstChar { it.uppercase() }
        val model = (Build.MODEL ?: "").trim()
        val name = (if (model.startsWith(man, true)) model else "$man $model").trim().ifEmpty { "Android" }
        return JSONObject()
            .put("id", prefs.deviceId)
            .put("kind", kind)
            .put("name", if (kind == "tv") "$name (APK TV)" else "$name (APK)")
    }

    /**
     * Antes de abrir o player: reserva o ecrã e devolve como pedir o vídeo.
     * Lança ApiException com a mensagem certa (ecrãs a mais, teto de tráfego, dispositivo bloqueado…).
     * Servidores antigos sem /play → null (usa o link de sempre).
     */
    suspend fun play(id: String): String? = try {
        val r = call("/play/${enc(id)}", "POST") as? JSONObject
        r?.optString("query")?.takeIf { it.isNotBlank() && it != "null" }
    } catch (e: ApiException) {
        if (e.code == 404 && e.errorCode == null) null else throw e
    }

    /** o player fechou → liberta o ecrã para outro aparelho */
    fun stop(id: String) {
        if (id.isNotBlank()) fire("/play/${enc(id)}/stop", "POST")
    }

    /** termina a sessão neste aparelho (também no servidor) */
    fun logout() {
        val t = prefs.token
        prefs.token = null
        prefs.userName = null
        prefs.userId = null
        prefs.avatarV = null
        prefs.profileId = null
        prefs.profileName = null
        prefs.profileColor = null
        prefs.profileIcon = null
        Profiles.chosen = false
        if (!t.isNullOrBlank()) background.launch { try { call("/auth/logout", "POST", tokenOverride = t) } catch (_: Exception) { } }
    }

    suspend fun call(
        path: String,
        method: String = "GET",
        body: JSONObject? = null,
        baseUrl: String? = null,
        auth: Boolean = true,
        tokenOverride: String? = null,
    ): Any? = withContext(Dispatchers.IO) {
        val url = (baseUrl ?: base()) + path
        val rb: RequestBody? = body?.toString()?.toRequestBody(JSON)
            ?: if (method == "POST" || method == "PUT") ByteArray(0).toRequestBody(null) else null
        val req = Request.Builder().url(url).method(method, rb)
        val token = tokenOverride ?: prefs.token
        if (auth && !token.isNullOrBlank()) req.header("Authorization", "Bearer $token")
        req.header("X-Device-Id", prefs.deviceId)
        // perfil escolhido: cada perfil tem o seu Continuar a ver, a sua lista e as suas sugestões
        val pid = prefs.profileId
        if (auth && !token.isNullOrBlank() && !pid.isNullOrBlank()) req.header("X-Profile", pid)

        val res = try {
            http.newCall(req.build()).execute()
        } catch (e: Exception) {
            throw ApiException(0, connectionError(baseUrl ?: base(), e))
        }
        res.use {
            val text = it.body?.string().orEmpty()
            if (text.trimStart().startsWith("<")) {
                throw ApiException(it.code, "A API não respondeu (${it.code}) em ${baseUrl ?: base()} — confirma o endereço")
            }
            val data: Any? = if (text.isBlank()) null else try { JSONTokener(text).nextValue() } catch (e: Exception) { text }
            val o = data as? JSONObject
            val serverMsg = o?.optString("error")?.takeIf { m -> m.isNotBlank() }
            val errCode = o?.optString("code")?.takeIf { c -> c.isNotBlank() }
            if (it.code == 401 && !path.startsWith("/auth/login")) {
                if (auth && tokenOverride == null) prefs.token = null
                throw ApiException(401, serverMsg ?: "Sessão necessária — entra com o teu utilizador", errCode)
            }
            if (!it.isSuccessful) {
                throw ApiException(it.code, serverMsg ?: "Erro ${it.code}", errCode, o?.optBoolean("pending") == true)
            }
            data
        }
    }

    private fun connectionError(url: String, e: Exception): String {
        val detail = generateSequence(e as Throwable) { it.cause }.mapNotNull { it.message }.lastOrNull()?.take(140)
        val hint = when {
            e is javax.net.ssl.SSLException && detail != null &&
                (detail.contains("valid", true) || detail.contains("expired", true)) -> "\nConfirma a data e a hora do aparelho."
            e is javax.net.ssl.SSLException -> "\nO servidor recusou a ligação HTTPS (o pedido pode estar a chegar a outra máquina, ex. o router)."
            e is java.net.UnknownHostException -> "\nO endereço não existe ou não há internet."
            else -> ""
        }
        // IP para onde o nome aponta neste aparelho (ajuda a perceber problemas de DNS / rede local)
        val ips = try {
            val host = java.net.URI(url).host
            java.net.InetAddress.getAllByName(host).joinToString(", ") { it.hostAddress ?: "" }
        } catch (_: Exception) { null }
        val ipInfo = ips?.let { "\nO nome aponta para: $it" } ?: ""
        return "Sem ligação a $url (${e.javaClass.simpleName}${detail?.let { ": $it" } ?: ""})$hint$ipInfo"
    }

    suspend fun obj(path: String): JSONObject = call(path) as? JSONObject ?: JSONObject()
    suspend fun arr(path: String): JSONArray = call(path) as? JSONArray ?: JSONArray()

    fun fire(path: String, method: String, body: JSONObject? = null) {
        background.launch { try { call(path, method, body) } catch (_: Exception) { } }
    }
}
