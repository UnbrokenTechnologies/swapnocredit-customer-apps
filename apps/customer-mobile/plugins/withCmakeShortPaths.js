const { withAppBuildGradle, withProjectBuildGradle } = require("expo/config-plugins");

/**
 * Prevents Windows CMake/Ninja MAX_PATH (260-char) failures when building
 * React Native Fabric/Codegen C++ object files (in :app and native library
 * modules like react-native-worklets) by moving CMake staging to a short
 * path and raising CMAKE_OBJECT_PATH_MAX so CMake hashes long names.
 */
module.exports = function withCmakeShortPaths(config) {
  config = withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== "groovy") return cfg;
    const marker = "CMAKE_OBJECT_PATH_MAX";
    if (cfg.modResults.contents.includes(marker)) return cfg;

    cfg.modResults.contents = cfg.modResults.contents.replace(
      /buildConfigField\s+"String",\s+"REACT_NATIVE_RELEASE_LEVEL"[^\n]*\n/,
      (match) =>
        `${match}        externalNativeBuild {\n            cmake {\n                arguments "-DCMAKE_OBJECT_PATH_MAX=230"\n            }\n        }\n`
    );

    cfg.modResults.contents = cfg.modResults.contents.replace(
      /namespace\s+'com\.swapnocredit\.customer'\n/,
      (match) =>
        `${match}    externalNativeBuild {\n        cmake {\n            buildStagingDirectory file("\${rootDir}/../../../.c")\n        }\n    }\n`
    );
    return cfg;
  });

  config = withProjectBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== "groovy") return cfg;
    const marker = "withCmakeShortPaths-subprojects";
    if (cfg.modResults.contents.includes(marker)) return cfg;

    cfg.modResults.contents += `\n// ${marker}\nsubprojects { subproject ->\n  subproject.plugins.withId("com.android.library") {\n    subproject.android {\n      externalNativeBuild {\n        cmake {\n          buildStagingDirectory file("\${rootDir}/../../../.c/\${subproject.name}")\n        }\n      }\n      defaultConfig {\n        externalNativeBuild {\n          cmake {\n            arguments "-DCMAKE_OBJECT_PATH_MAX=230"\n          }\n        }\n      }\n    }\n  }\n}\n`;
    return cfg;
  });

  return config;
};
