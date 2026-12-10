const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const rootDir = path.join(__dirname, "..");

const required = [
  "scripts/health-report.js",
  "scripts/runtime-health-report.js",
  "scripts/probe-browser-page.js",
  "scripts/probe-reader.js",
  "scripts/probe-translation.js",
  "scripts/create-mac-launcher.js",
  "scripts/build-macos.js",
  "scripts/packaged-macos-check.js",
  "src/main/main.js",
  "src/main/data/recommendedSourcePacks.json",
  "src/main/services/adaptiveStrategyEngine.js",
  "src/main/services/antiBot.js",
  "src/main/services/archive.js",
  "src/main/services/articleCache.js",
  "src/main/services/articleDiscoveryPipeline.js",
  "src/main/services/articlePicker.js",
  "src/main/services/articlePipeline.js",
  "src/main/services/articlePrefetcher.js",
  "src/main/services/bookmarks.js",
  "src/main/services/browserArticleDiscovery.js",
  "src/main/services/browserExtractionController.js",
  "src/main/services/bypassRegistry.js",
  "src/main/services/candidateFilter.js",
  "src/main/services/candidateNormalizer.js",
  "src/main/services/candidateRanker.js",
  "src/main/services/capabilityContract.js",
  "src/main/services/capabilityExecutionContext.js",
  "src/main/services/capabilityRegistry.js",
  "src/main/services/capabilityRunner.js",
  "src/main/services/closeKnowledgeOnQuit.js",
  "src/main/services/extractionQualityEvaluator.js",
  "src/main/services/extractionSession.js",
  "src/main/services/fallbackStormProtector.js",
  "src/main/services/feedDiscovery.js",
  "src/main/services/feedReader.js",
  "src/main/services/groqAnalyzer.js",
  "src/main/services/groqTranslator.js",
  "src/main/services/historyStore.js",
  "src/main/services/htmlSanitizer.js",
  "src/main/services/httpClient.js",
  "src/main/services/inputValidation.js",
  "src/main/services/jsonFile.js",
  "src/main/services/knowledgeAnalysisQueue.js",
  "src/main/services/knowledgeDatabase.js",
  "src/main/services/maintenance.js",
  "src/main/services/networkDiagnostics.js",
  "src/main/services/paywallDetection.js",
  "src/main/services/pipelineReplayReport.js",
  "src/main/services/pipelineTrace.js",
  "src/main/services/policies.js",
  "src/main/services/policyContract.js",
  "src/main/services/portableLibrary.js",
  "src/main/services/queuedReading.js",
  "src/main/services/readerMode.js",
  "src/main/services/readingInsights.js",
  "src/main/services/readingLoopService.js",
  "src/main/services/readingLoopState.js",
  "src/main/services/readingLoopStore.js",
  "src/main/services/readingMarks.js",
  "src/main/services/requestBlocker.js",
  "src/main/services/requestClassification.js",
  "src/main/services/requestCostModel.js",
  "src/main/services/requestGovernance.js",
  "src/main/services/requestGovernor.js",
  "src/main/services/runtimeDiagnosticsStore.js",
  "src/main/services/runtimeHealthReport.js",
  "src/main/services/secureSettingsStore.js",
  "src/main/services/siteHealthStore.js",
  "src/main/services/siteStore.js",
  "src/main/services/siteStrategies.js",
  "src/main/services/sitemapReader.js",
  "src/main/services/sourcePacks.js",
  "src/main/services/translationStore.js",
  "src/main/services/translator.js",
  "src/main/sites/atlantic.js",
  "src/main/sites/economist.js",
  "src/main/sites/guardian.js",
  "src/main/sites/newyorker.js",
  "src/main/sites/nyt.js",
  "src/main/sites/pulitzer.js",
  "src/preload/preload.js",
  "src/renderer/index.html",
  "src/renderer/app.js",
  "src/renderer/boundedCache.js",
  "src/renderer/documentFind.js",
  "src/renderer/editorial-reader.css",
  "src/renderer/insightsUi.js",
  "src/renderer/knowledgeCopy.js",
  "src/renderer/knowledgeUi.js",
  "src/renderer/librarySourcesUi.js",
  "src/renderer/local-intake.css",
  "src/renderer/localIntake.js",
  "src/renderer/localRereader.js",
  "src/renderer/nextReadingSession.js",
  "src/renderer/onboardingSelection.js",
  "src/renderer/onboardingUi.js",
  "src/renderer/portable-library.css",
  "src/renderer/portableLibrary.js",
  "src/renderer/queued-reading.css",
  "src/renderer/queuedReading.js",
  "src/renderer/quoteCardStudio.js",
  "src/renderer/reader-studio.css",
  "src/renderer/readerUtils.js",
  "src/renderer/reading-loop.css",
  "src/renderer/readingAnchor.js",
  "src/renderer/readingLoopView.js",
  "src/renderer/readingTracker.js",
  "src/renderer/refined.css",
  "src/renderer/runtimeReporter.js",
  "src/renderer/selectionSnap.js",
  "src/renderer/shelfUi.js",
  "src/renderer/starterEssay.js",
  "src/renderer/styles.css",
  "src/renderer/voiceReader.js"
];

function collectJsFiles(dirPath) {
  const results = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectJsFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".js")) {
      results.push(fullPath);
    }
  }
  return results;
}

let ok = true;
for (const file of required) {
  const fullPath = path.join(rootDir, file);
  if (!fs.existsSync(fullPath)) {
    console.error(`missing: ${file}`);
    ok = false;
  }
}

const jsFiles = collectJsFiles(path.join(rootDir, "src")).sort();
for (const fullPath of jsFiles) {
  try {
    execFileSync(process.execPath, ["--check", fullPath], { stdio: "pipe" });
  } catch (error) {
    const rel = path.relative(rootDir, fullPath);
    console.error(`syntax check failed: ${rel}`);
    if (error.stderr) console.error(error.stderr.toString("utf8").trim());
    ok = false;
  }
}

if (!ok) {
  process.exit(1);
}

console.log(`smoke check passed (${required.length} files present, ${jsFiles.length} src/**/*.js syntax-checked)`);
