const { withAppBuildGradle } = require("expo/config-plugins");

/**
 * Prevents Windows CMake/Ninja MAX_PATH (260-char) failures when building
 * React Native Fabric/Codegen C++ object files by moving CMake staging to
 * a short path and raising CMAKE_OBJECT_PATH_MAX so CMake hashes long names.
 */
module.exports = function withCmakeShortPaths(config) {
  return withAppBuildGradle(config, (cfg) => {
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
};
