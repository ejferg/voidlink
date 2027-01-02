# Preserve kotlinx.serialization serializers & WebRTC JNI callbacks in :core-client
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.AnnotationsKt
-keep,includedescriptorclasses class com.cynthia.core.**$$serializer { *; }
-keepclassmembers class com.cynthia.core.** {
    *** Companion;
}
-keepclasseswithmembers class com.cynthia.core.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep class org.webrtc.** { *; }
