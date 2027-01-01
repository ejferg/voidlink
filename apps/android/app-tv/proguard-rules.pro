# R8 / ProGuard rules for VoidLink TV (com.voidlink.tv)
-keep class org.webrtc.** { *; }
-dontwarn org.webrtc.**

# kotlinx.serialization
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.AnnotationsKt
-keep,includedescriptorclasses class com.voidlink.**$$serializer { *; }
-keepclassmembers class com.voidlink.** {
    *** Companion;
}
-keepclasseswithmembers class com.voidlink.** {
    kotlinx.serialization.KSerializer serializer(...);
}

# OkHttp optional platform annotations
-dontwarn okhttp3.internal.platform.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
