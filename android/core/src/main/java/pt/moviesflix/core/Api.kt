package pt.moviesflix.core

import android.content.Context
import android.net.Uri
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

class ApiException(val code: Int, message: String) : Exception(message)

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

    val loggedIn: Boolean get() = !token.isNullOrBlank()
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

    fun imageUrl(id: String?): String? = id?.let { "${base()}/media/${enc(it)}/image${tq()}" }
    fun streamUrl(id: String): String = "${base()}/media/${enc(id)}/stream${tq()}"
    fun subtitleUrl(id: String): String = "${base()}/media/${enc(id)}/subtitle.vtt${tq()}"

    suspend fun call(
        path: String,
        method: String = "GET",
        body: JSONObject? = null,
        baseUrl: String? = null,
        auth: Boolean = true,
    ): Any? = withContext(Dispatchers.IO) {
        val url = (baseUrl ?: base()) + path
        val rb: RequestBody? = body?.toString()?.toRequestBody(JSON)
            ?: if (method == "POST" || method == "PUT") ByteArray(0).toRequestBody(null) else null
        val req = Request.Builder().url(url).method(method, rb)
        val token = prefs.token
        if (auth && !token.isNullOrBlank()) req.header("Authorization", "Bearer $token")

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
            if (it.code == 401 && !path.startsWith("/auth/login")) {
                if (auth) prefs.token = null
                throw ApiException(401, "Sessão necessária — entra com o teu utilizador")
            }
            if (!it.isSuccessful) {
                val msg = (data as? JSONObject)?.optString("error")?.takeIf { m -> m.isNotBlank() } ?: "Erro ${it.code}"
                throw ApiException(it.code, msg)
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
