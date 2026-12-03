package pt.moviesflix.core

import android.content.Context
import okhttp3.OkHttpClient
import org.conscrypt.Conscrypt
import java.security.KeyStore
import java.security.Security
import java.security.cert.CertificateFactory
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager

/**
 * HTTPS que funciona também em TVs/telemóveis antigos:
 * - Conscrypt (TLS 1.3 e cifras modernas mesmo em Android 5–9)
 * - confia nas raízes do sistema + nas raízes atuais incluídas na app (ex. Let's Encrypt ISRG Root X1/X2)
 */
object Tls {
    fun install() {
        try { Security.insertProviderAt(Conscrypt.newProvider(), 1) } catch (_: Throwable) { }
    }

    private fun trustManager(ctx: Context): X509TrustManager {
        val ks = KeyStore.getInstance(KeyStore.getDefaultType())
        ks.load(null, null)
        val sysTmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
        sysTmf.init(null as KeyStore?)
        sysTmf.trustManagers.filterIsInstance<X509TrustManager>().firstOrNull()
            ?.acceptedIssuers?.forEachIndexed { i, c -> ks.setCertificateEntry("sys$i", c) }
        val cf = CertificateFactory.getInstance("X.509")
        ctx.resources.openRawResource(R.raw.moviesflix_cas).use { input ->
            cf.generateCertificates(input).forEachIndexed { i, c -> ks.setCertificateEntry("app$i", c) }
        }
        val tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
        tmf.init(ks)
        return tmf.trustManagers.filterIsInstance<X509TrustManager>().first()
    }

    fun client(ctx: Context): OkHttpClient {
        val b = OkHttpClient.Builder()
            .connectTimeout(20, TimeUnit.SECONDS)
            .readTimeout(40, TimeUnit.SECONDS)
        try {
            val tm = trustManager(ctx)
            val ssl = SSLContext.getInstance("TLS")
            ssl.init(null, arrayOf(tm), null)
            b.sslSocketFactory(ssl.socketFactory, tm)
        } catch (_: Throwable) {
            // se algo falhar fica a configuração do sistema
        }
        return b.build()
    }
}
