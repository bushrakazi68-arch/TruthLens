import test from 'node:test';
import assert from 'node:assert/strict';
import { detectLanguageFromText, loadSavedVoiceLanguage } from './languages.ts';
import { buildSimplifiedReport } from './reportBuilder.ts';
import {
  buildAnalysisPdfDocument,
  hasNonWinAnsiScript,
  prepareEnglishReportForPdf,
  sanitizePdfText,
} from './pdfReportGenerator.ts';
import type { VoiceAnalyticsEvidence } from './VoiceSessionManager.ts';

test('detectLanguageFromText accurately distinguishes English, Hinglish, Hindi, Marathi, Telugu', () => {
  assert.equal(detectLanguageFromText('What is the current misinformation trend in India?'), 'en');
  assert.equal(detectLanguageFromText('India mein abhi kya afwah chal rahi hai batao'), 'hinglish');
  assert.equal(detectLanguageFromText('भारत में अभी क्या अफवाह चल रही है'), 'hi');
  assert.equal(detectLanguageFromText('महाराष्ट्रातील सध्याची माहिती सांगा'), 'mr');
  assert.equal(detectLanguageFromText('తెలంగాణలో ప్రస్తుత సమాచారం ఏమిటి'), 'te');
});

test('buildSimplifiedReport handles dropped claims cleanly with calculation steps and skipped stages', () => {
  const ev: VoiceAnalyticsEvidence = {
    id: 'ev-1',
    toolName: 'investigate_claim_text',
    arguments: { claim_text: 'Did someone use offensive language?' },
    receivedAt: '03:46:25 AM',
    result: {
      data_available: true,
      investigated: true,
      dropped: true,
      claim_tested: 'Did someone use offensive language?',
      is_misinformation: false,
      severity: 1,
      confidence: 0.3,
      suspicion_score: 0.0,
      language: 'en',
      drop_code: 'not_misinformation',
      drop_reason: 'model judged it NOT misinformation (severity 1/10, confidence 0.30)',
      rationale: 'Neutral question rather than a misinformation assertion.',
    },
  };

  const report = buildSimplifiedReport(ev, []);
  assert.equal(report.verdictLabel, 'Dropped — Not Misinformation');
  assert.equal(report.keyMetrics.length, 4);
  assert.equal(report.pipelineStages.find((s) => s.id === 'detector')?.status, 'dropped');
  assert.equal(report.pipelineStages.find((s) => s.id === 'origin')?.status, 'skipped');
  assert.equal(report.calculationSteps.length, 3);
});

test('buildSimplifiedReport summarizes aggregate analytics with severity & filter steps', () => {
  const ev: VoiceAnalyticsEvidence = {
    id: 'ev-2',
    toolName: 'get_geographic_analytics',
    arguments: { region: 'India', time_period: '7d' },
    receivedAt: '03:50:00 AM',
    result: {
      time_window: { time_period: '7d' },
      data_freshness: { newest_record_at: '2026-12-09T20:39:59Z' },
      primary: {
        region: 'India',
        data_available: true,
        sample_size: 29,
        denominator: 51,
        match_breakdown: {
          explicit_location_or_global_matches: 10,
          regional_outlet_or_language_proxy_matches: 19,
        },
        metrics: {
          total_claims: 29,
          flagged_high_critical: 4,
          under_review: 2,
          corrections_published: 1,
          severity_distribution: { critical: 1, high: 3, medium: 15, low: 10 },
        },
      },
    },
  };

  const report = buildSimplifiedReport(ev, []);
  assert.equal(report.scope, 'India');
  assert.equal(report.pipelineStages.length, 4);
  assert.ok(report.calculationSteps.length >= 2);
  assert.ok(report.inspectionCharts.length >= 2);
});

test('loadSavedVoiceLanguage defaults to English (en)', () => {
  assert.equal(loadSavedVoiceLanguage(), 'en');
});

test('PDF generator produces strictly 2 pages and strips/prevents non-WinAnsi Devanagari corruption', async () => {
  const ev: VoiceAnalyticsEvidence = {
    id: 'ev-pdf-1',
    toolName: 'get_trend_analysis',
    arguments: { region: 'Maharashtra', time_period: '7d' },
    receivedAt: '04:22:00 AM',
    result: {
      geographic_scope: 'Maharashtra',
      time_period: '7d',
      trend_direction: 'increasing',
      first_half_count: 2,
      second_half_count: 9,
      total_in_window: 11,
      buckets: [
        { label: 'Dec 04', count: 0, high_critical_count: 0 },
        { label: 'Dec 05', count: 1, high_critical_count: 0 },
        { label: 'Dec 06', count: 1, high_critical_count: 1 },
        { label: 'Dec 07', count: 0, high_critical_count: 0 },
        { label: 'Dec 08', count: 5, high_critical_count: 2 },
        { label: 'Dec 09', count: 4, high_critical_count: 1 },
      ],
      top_claims: [
        {
          claim: 'Sample Maharashtra flood rumour verified against official records',
          severity_score: 7,
          category: 'geopolitics',
          post_source: 'rss',
          origin_source: 'Regional Feed',
          review_status: 'under_review',
        },
      ],
      summary: {
        total_claims: 11,
        flagged_high_critical: 4,
        under_review: 10,
        corrections_published: 1,
        severity_distribution: { critical: 1, high: 3, medium: 5, low: 2 },
      },
      data_freshness: { newest_record_at: '2026-12-09T20:39:59Z' },
    },
  };

  const report = buildSimplifiedReport(ev, [
    {
      id: 'a-1',
      role: 'assistant',
      text: 'TruthLens के डेटा के अनुसार, महाराष्ट्र में पिछले 7 दिनों में 11 मामले पाए गए।',
      timestamp: '04:22 AM',
      finalized: true,
    },
  ]);

  assert.equal(hasNonWinAnsiScript(report.assistantConclusion), true);
  const prepared = await prepareEnglishReportForPdf(report);
  assert.equal(hasNonWinAnsiScript(prepared.assistantConclusion), false);
  assert.ok(!/G\s+5\?6M/.test(prepared.assistantConclusion));
  assert.equal(sanitizePdfText('Hello “World” — Test…'), 'Hello "World" - Test...');

  const doc = buildAnalysisPdfDocument(prepared);
  assert.equal(doc.getNumberOfPages(), 2);
});
