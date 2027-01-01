plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
}

android {
    namespace = "com.voidlink.tv"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.voidlink.tv"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0-android"
    }

    splits {
        abi {
            isEnable = true
            reset()
            // 2015 Shield Pro & Google TV Streamer 4K (arm64-v8a) + 2019 Shield Cylinder (armeabi-v7a)
            include("arm64-v8a", "armeabi-v7a")
            isUniversalApk = false
        }
    }

    signingConfigs {
        // Optional env-driven release signing for physical fleet soak builds.
        // Never commit *.jks, *.keystore, or keystore passwords into git.
        val ksPath = System.getenv("VOIDLINK_ANDROID_KEYSTORE")?.trim().orEmpty()
        if (ksPath.isNotEmpty() && file(ksPath).exists()) {
            create("release") {
                storeFile = file(ksPath)
                storePassword = System.getenv("VOIDLINK_ANDROID_KEYSTORE_PASSWORD").orEmpty()
                keyAlias = System.getenv("VOIDLINK_ANDROID_KEY_ALIAS").orEmpty()
                keyPassword = System.getenv("VOIDLINK_ANDROID_KEY_PASSWORD").orEmpty()
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            signingConfigs.findByName("release")?.let { signingConfig = it }
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
        }
        debug {
            isMinifyEnabled = false
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    packaging {
        jniLibs {
            useLegacyPackaging = false
        }
        resources {
            excludes += setOf(
                "META-INF/LICENSE*",
                "META-INF/NOTICE*",
                "META-INF/AL2.0",
                "META-INF/LGPL2.1",
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation(project(":core-client"))
    implementation(project(":ui-tv"))

    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.profileinstaller)

    testImplementation(libs.junit)
}
