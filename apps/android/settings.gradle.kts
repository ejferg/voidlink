pluginManagement {
    repositories {
        google {
            content {
                includeGroupByRegex("com\\.android.*")
                includeGroupByRegex("com\\.google.*")
                includeGroupByRegex("androidx.*")
            }
        }
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "voidlink-android"

// UI-agnostic streaming, TOFU TLS, discovery, pairing, WebRTC, audio & input engine
include(":core-client")

// 10-foot Jetpack Compose for TV UI (structured cleanly for future :ui-mobile / :app-mobile)
include(":ui-tv")
include(":app-tv")
