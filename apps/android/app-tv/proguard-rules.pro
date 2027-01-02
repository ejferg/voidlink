# R8 / ProGuard rules for Cynthia TV (com.cynthia.tv)
-keep class org.webrtc.** { *; }
-dontwarn org.webrtc.**

# kotlinx.serialization
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.AnnotationsKt
-keep,includedescriptorclasses class com.cynthia.**$$serializer { *; }
-keepclassmembers class com.cynthia.** {
    *** Companion;
}
-keepclasseswithmembers class com.cynthia.** {
    kotlinx.serialization.KSerializer serializer(...);
}

# OkHttp optional platform annotations
-dontwarn okhttp3.internal.platform.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
