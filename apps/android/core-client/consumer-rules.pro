# Preserve kotlinx.serialization serializers & WebRTC JNI callbacks in :core-client
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.AnnotationsKt
-keep,includedescriptorclasses class com.voidlink.core.**$$serializer { *; }
-keepclassmembers class com.voidlink.core.** {
    *** Companion;
}
-keepclasseswithmembers class com.voidlink.core.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep class org.webrtc.** { *; }
