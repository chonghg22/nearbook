import java.util.Properties

plugins {
    id("com.android.application")
}

val siteHost = "www.near-book.com"

// 서명 정보는 저장소 밖 파일에서 읽는다. 파일이 없으면 release도 debug 키로 서명한다(Play 업로드 불가).
val keystorePropertiesPath = providers.environmentVariable("NEARBOOK_KEYSTORE_PROPERTIES")
    .orElse(providers.gradleProperty("nearbook.keystoreProperties"))
    .orNull
val keystorePropertiesFile = keystorePropertiesPath?.let(::file)?.takeIf { it.isFile }
val keystoreProperties = Properties().apply {
    keystorePropertiesFile?.inputStream()?.use(::load)
}

android {
    namespace = "com.nearbook.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.nearbook.app"
        // 26: 적응형 아이콘이 기본 지원되는 첫 버전. 근거는 README의 "지원 버전" 참고.
        minSdk = 26
        // Play 요구: 2026-08-31부터 새 앱은 API 36 이상.
        targetSdk = 36
        versionCode = 1
        versionName = "1.0.0"

        manifestPlaceholders["siteHost"] = siteHost
        resValue("string", "launch_url", "https://$siteHost/?source=android-app")
        resValue(
            "string",
            "asset_statements",
            """[{\"relation\":[\"delegate_permission/common.handle_all_urls\"],\"target\":{\"namespace\":\"web\",\"site\":\"https://$siteHost\"}}]""",
        )
    }

    signingConfigs {
        if (keystorePropertiesFile != null) {
            create("upload") {
                storeFile = keystorePropertiesFile.resolveSibling(keystoreProperties.getProperty("storeFile"))
                storePassword = keystoreProperties.getProperty("storePassword")
                keyAlias = keystoreProperties.getProperty("keyAlias")
                keyPassword = keystoreProperties.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            signingConfig = signingConfigs.findByName("upload") ?: signingConfigs.getByName("debug")
        }
    }

    buildFeatures {
        resValues = true
    }

    androidResources {
        localeFilters += "ko"
    }
}

if (keystorePropertiesFile == null) {
    logger.warn("업로드 키 설정이 없어 release를 debug 키로 서명합니다. 이 결과물은 Play에 올릴 수 없습니다.")
}

dependencies {
    implementation("com.google.androidbrowserhelper:androidbrowserhelper:2.8.0")
}
