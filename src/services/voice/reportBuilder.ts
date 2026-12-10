import type {
  VoiceAnalyticsEvidence,
  VoiceTranscriptEntry,
} from './VoiceSessionManager';

export interface PipelineStageNode {
  id: string;
  label: string;
  detail: string;
  status: 'executed' | 'dropped' | 'skipped';
}

export interface CalculationStep {
  step: number;
  title: string;
  formula: string;
  inputs: string;
  output: string;
  simpleExplanation: string;
}

export interface ReportEvidenceItem {
  title: string;
  meta: string;
  url?: string;
}

export interface ReportChartSeriesItem {
  label: string;
  value: number;
  secondaryValue?: number;
  tone?: 'accent' | 'alert' | 'warn' | 'muted' | 'trust';
}

export interface ReportChartData {
  kind: 'trend' | 'comparison' | 'severity' | 'spread' | 'screening';
  title: string;
  subtitle: string;
  primaryLegend: string;
  secondaryLegend?: string;
  series: ReportChartSeriesItem[];
}

export interface MisinfoSourceEntry {
  sourceName: string;
  detail: string;
  severityOrRole: string;
  timestamp: string;
  url?: string;
}

export interface StructuredAnalysisReport {
  reportId: string;
  title: string;
  generatedAt: string;
  toolName: string;
  scope: string;
  timePeriod: string;
  dataFreshness: string;
  verdictLabel: string;
  verdictTone: 'trust' | 'alert' | 'warn' | 'muted';
  executiveSummary: string;
  assistantConclusion: string;
  keyMetrics: Array<{ label: string; value: string }>;
  pipelineStages: PipelineStageNode[];
  calculationSteps: CalculationStep[];
  evidenceSources: ReportEvidenceItem[];
  inspectionCharts: ReportChartData[];
  misinfoSources: MisinfoSourceEntry[];
  limitations: string[];
  dataSource: string;
}

function fmtTime(raw?: string | null): string {
  if (!raw) return 'Not available';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function cleanAssistantText(text: string): string {
  return text
    .replace(/\*\*/g, '')
    .replace(/([.?!])(\d+\.)\s*/g, '$1\n$2 ')
    .trim();
}

export function buildSimplifiedReport(
  evidence: VoiceAnalyticsEvidence,
  transcript: VoiceTranscriptEntry[],
): StructuredAnalysisReport {
  const r = evidence.result || {};
  const primary = r.primary || r;
  const metrics = primary.metrics || r.summary || {};
  const now = new Date();
  const reportId = `TL-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${evidence.id.slice(-4).toUpperCase()}`;

  const lastAssistant = [...transcript]
    .reverse()
    .find((t) => t.role === 'assistant' && t.text.trim());
  const assistantConclusion = lastAssistant ? cleanAssistantText(lastAssistant.text) : '';

  const scope =
    primary.region ||
    r.geographic_scope ||
    r.brief?.claim ||
    r.claim_tested ||
    r.claim ||
    (evidence.arguments?.region as string) ||
    (evidence.arguments?.scope as string) ||
    'TruthLens Dataset';

  const timePeriod =
    r.time_window?.time_period ||
    r.time_period ||
    (evidence.arguments?.time_period as string) ||
    (evidence.toolName === 'investigate_claim_text' ? 'Real-time evaluation' : 'all');

  const freshness = fmtTime(
    r.data_freshness?.newest_record_at || r.data_freshness?.queried_at || now.toISOString(),
  );

  const keyMetrics: Array<{ label: string; value: string }> = [];
  const pipelineStages: PipelineStageNode[] = [];
  const calculationSteps: CalculationStep[] = [];
  const evidenceSources: ReportEvidenceItem[] = [];
  const inspectionCharts: ReportChartData[] = [];
  const misinfoSources: MisinfoSourceEntry[] = [];
  const limitations: string[] = [];

  if (Array.isArray(r.limitations)) limitations.push(...r.limitations.map(String));
  if (Array.isArray(primary.limitations)) limitations.push(...primary.limitations.map(String));
  if (primary.coverage_note) limitations.push(String(primary.coverage_note));

  let title = 'TruthLens Analytics & Methodology Report';
  let verdictLabel = 'Verified Backend Output';
  let verdictTone: StructuredAnalysisReport['verdictTone'] = 'trust';
  let executiveSummary = '';

  // ── CASE 1: Claim dropped early at Claim Detector ──────────────────────
  if (evidence.toolName === 'investigate_claim_text' && r.dropped) {
    title = 'TruthLens Claim Screening Report';
    verdictLabel = 'Dropped — Not Misinformation';
    verdictTone = 'trust';
    const sev = r.severity ?? 1;
    const conf = typeof r.confidence === 'number' ? r.confidence : 0;
    const susp = typeof r.suspicion_score === 'number' ? r.suspicion_score : 0;

    executiveSummary =
      `The submitted input ("${r.claim_tested || r.original_text || scope}") was evaluated by the TruthLens Claim Detector ` +
      `and stopped at Stage 1 because it did not meet the misinformation threshold (Severity ${sev}/10, Confidence ${(conf * 100).toFixed(0)}%). ` +
      (r.rationale ? `Rationale: ${r.rationale}` : '');

    keyMetrics.push(
      { label: 'Is Misinformation', value: r.is_misinformation ? 'Yes' : 'No' },
      { label: 'Severity Score', value: `${sev} / 10` },
      { label: 'Detector Confidence', value: `${(conf * 100).toFixed(0)}% (${conf.toFixed(2)})` },
      { label: 'Ingest Suspicion', value: susp.toFixed(2) },
    );

    pipelineStages.push(
      { id: 'input', label: '1. Input & Language', detail: `Language: ${r.language || 'en'}`, status: 'executed' },
      { id: 'detector', label: '2. Claim Detector', detail: `Severity ${sev}/10 · Conf ${conf.toFixed(2)}`, status: 'dropped' },
      { id: 'origin', label: '3. Origin Tracer', detail: 'Skipped (early stop)', status: 'skipped' },
      { id: 'spread', label: '4. Spread Predictor', detail: 'Skipped (early stop)', status: 'skipped' },
      { id: 'rag', label: '5. RAG & HITL Gate', detail: 'Skipped (not stored)', status: 'skipped' },
    );

    calculationSteps.push(
      {
        step: 1,
        title: 'Heuristic Pre-Filter & Language Tagging',
        formula: 'suspicion_score = min(weighted_cues / 8.0, 1.0)',
        inputs: `Text length: ${(r.original_text || r.claim_tested || '').length} chars · Language: ${r.language || 'en'}`,
        output: `suspicion_score = ${susp.toFixed(3)}`,
        simpleExplanation:
          'TruthLens first tags the language using Unicode script detection and checks for sensationalist or viral cues. This score is only a pre-filter signal and never decides truth on its own.',
      },
      {
        step: 2,
        title: 'Claim Detector Rubric Scoring (Groq LLM)',
        formula: 'severity in [1..10], confidence in [0.00..1.00], is_misinformation in {true, false}',
        inputs: `Claim candidate: "${r.claim_tested || scope}"`,
        output: `is_misinformation=${Boolean(r.is_misinformation)}, severity=${sev}/10, confidence=${conf.toFixed(2)}`,
        simpleExplanation:
          r.rationale ||
          'The detector scores the claim against fixed 1–10 severity anchors (1 = neutral/question/factual, 9–10 = severe public harm) and outputs a calibrated confidence.',
      },
      {
        step: 3,
        title: 'Conditional LangGraph Routing Decision',
        formula: 'DROP if (!is_misinformation && severity <= 3) OR (confidence < 0.40 && severity <= 4)',
        inputs: `is_misinformation=${Boolean(r.is_misinformation)}, severity=${sev}, confidence=${conf.toFixed(2)}`,
        output: `status = "dropped" (${r.drop_reason || r.drop_code || 'below misinformation threshold'})`,
        simpleExplanation:
          'Because the input scored below the tracking threshold, TruthLens deliberately exited the pipeline early and did not store a false-alarm incident in Neo4j.',
      },
    );

    limitations.push('Dropped inputs are not persisted in Neo4j and do not run Origin Tracing, Spread Prediction, or RAG rebuttal drafting.');

    inspectionCharts.push({
      kind: 'screening',
      title: 'Claim Detector Screening Signals vs Thresholds',
      subtitle: 'Scaled 0-100 comparison against misinformation tracking gates',
      primaryLegend: 'Observed Score (%)',
      series: [
        { label: 'Severity (/10)', value: Math.round((Number(sev) / 10) * 100), tone: 'trust' },
        { label: 'Confidence', value: Math.round(conf * 100), tone: 'accent' },
        { label: 'Suspicion', value: Math.round(susp * 100), tone: 'warn' },
        { label: 'HITL Gate (90%)', value: 90, tone: 'muted' },
      ],
    });
    misinfoSources.push({
      sourceName: 'Live Voice / User Input',
      detail: String(r.claim_tested || r.original_text || scope).slice(0, 95),
      severityOrRole: `Dropped (Sev ${sev}/10)`,
      timestamp: fmtTime(now.toISOString()),
    });
  }
  // ── CASE 2: Full Claim Investigation / Origin / Spread ─────────────────
  else if (
    r.detector ||
    r.origin ||
    r.spread ||
    evidence.toolName === 'get_investigation_details' ||
    evidence.toolName === 'get_origin_analysis' ||
    evidence.toolName === 'get_spread_analysis'
  ) {
    title = 'TruthLens Claim Investigation & Calculation Report';
    const brief = r.brief || {};
    const det = r.detector || {};
    const orig = r.origin || r;
    const spr = r.spread || r;
    const nar = r.narrative || {};

    const sev = det.severity ?? brief.severity_score ?? '—';
    const conf = typeof det.confidence === 'number' ? det.confidence : brief.detection_confidence;
    const risk = typeof spr.risk_score === 'number' ? spr.risk_score : brief.risk_score;
    const r0 = spr.r0 ?? brief.spread_r0;

    const isHigh = Number(sev) >= 6;
    verdictLabel =
      brief.review_status === 'approved'
        ? 'Approved Correction'
        : isHigh
        ? 'High-Severity Misinformation Flagged'
        : 'Tracked Claim Analysis';
    verdictTone = brief.review_status === 'approved' ? 'trust' : isHigh ? 'alert' : 'warn';

    executiveSummary =
      `TruthLens analyzed "${brief.claim || r.claim || scope}" across its multi-agent pipeline. ` +
      (det.rationale ? `${det.rationale} ` : '') +
      (typeof risk === 'number' ? `Composite spread risk is ${risk.toFixed(2)} (R0 = ${r0 ?? '—'}).` : '');

    if (sev !== '—') keyMetrics.push({ label: 'Severity', value: `${sev} / 10` });
    if (typeof conf === 'number') keyMetrics.push({ label: 'Detection Confidence', value: `${(conf * 100).toFixed(0)}%` });
    if (typeof risk === 'number') keyMetrics.push({ label: 'Spread Risk Score', value: risk.toFixed(3) });
    if (r0 !== undefined && r0 !== null) keyMetrics.push({ label: 'Viral Factor (R0)', value: `${r0}x` });

    pipelineStages.push(
      { id: 'detector', label: '1. Claim Detector', detail: sev !== '—' ? `Severity ${sev}/10` : 'Evaluated', status: det.status || brief.detection_status ? 'executed' : 'skipped' },
      { id: 'origin', label: '2. Origin Tracer', detail: `${orig.outlet_count ?? 0} outlet(s)`, status: orig.status || orig.origin_status ? 'executed' : 'skipped' },
      { id: 'spread', label: '3. Spread Predictor', detail: typeof risk === 'number' ? `Risk ${risk.toFixed(2)}` : 'No spread data', status: spr.status || spr.spread_status ? 'executed' : 'skipped' },
      { id: 'rag', label: '4. RAG Evidence Drafter', detail: `${nar.evidence_count ?? 0} source(s)`, status: nar.status ? 'executed' : 'skipped' },
      { id: 'hitl', label: '5. HITL Gate', detail: `Review: ${brief.review_status || 'pending'}`, status: brief.review_status || det.status === 'review_required' ? 'executed' : 'skipped' },
    );

    if (sev !== '—') {
      calculationSteps.push({
        step: 1,
        title: 'Claim Detection & Severity Gate',
        formula: 'HITL Gate triggers if severity >= 9 AND confidence >= 0.60',
        inputs: `Severity=${sev}/10, Confidence=${typeof conf === 'number' ? conf.toFixed(2) : '—'}`,
        output: `detection_status = "${det.status || brief.detection_status || 'tracked'}"`,
        simpleExplanation:
          det.rationale ||
          'The Claim Detector extracts a canonical English assertion, scores potential harm from 1–10, and decides whether to route straight to human review.',
      });
    }

    if (orig.status || orig.origin_status) {
      const outlets = Number(orig.outlet_count || 0);
      calculationSteps.push({
        step: calculationSteps.length + 1,
        title: 'Origin Provenance Graph Calculation',
        formula: 'origin_confidence = 0.40 + (0.30 if timestamp) + min(0.30, 0.10 * (outlets - 1))',
        inputs: `Earliest source="${orig.source || orig.earliest_source || 'unknown'}", outlets=${outlets}, first_seen="${orig.first_seen || 'unknown'}"`,
        output: `origin_confidence = ${orig.confidence ?? orig.origin_confidence ?? '—'}`,
        simpleExplanation:
          orig.summary || orig.origin_summary ||
          'Neo4j orders all (:Claim)-[:REPORTED_BY]->(:Source) sightings chronologically by UTC timestamp to identify the earliest recorded outlet.',
      });
    }

    if (typeof risk === 'number') {
      calculationSteps.push({
        step: calculationSteps.length + 1,
        title: 'Deterministic 5-Factor Spread Risk & 6h Reach Projection',
        formula: 'risk = (0.30*sev + 0.20*susp + 0.20*vel + 0.15*outlets + 0.15*conf) * (1.0 if misinfo else 0.4); R0 = 0.8 + risk*3.6 + f_vel*0.6',
        inputs: `Current reach est=${spr.current_reach ?? spr.current_reach_est ?? '—'}, velocity=${spr.velocity_outlets_per_day ?? '—'} outlets/day`,
        output: `risk=${risk.toFixed(3)}, R0=${r0 ?? '—'}, 6h uncontained=${spr.projected_6h_uncontained ?? '—'} vs contained=${spr.projected_6h_contained ?? '—'} (-${spr.reduction_pct ?? 0}%)`,
        simpleExplanation:
          'Spread Predictor combines detector severity, ingestion suspicion, sighting velocity, outlet count, and confidence using fixed transparent weights—no black-box ML guessing.',
      });
    }

    if (nar.status) {
      calculationSteps.push({
        step: calculationSteps.length + 1,
        title: 'Evidence-Grounded Counter-Narrative & SHA-256 Audit Chain',
        formula: 'Each audit event hashes (seq, claim_id, action, details, ts_iso, prev_hash) with SHA-256',
        inputs: `Retrieved RAG docs=${nar.evidence_count ?? 0}, Chain check=${r.methodology?.audit_chain_integrity?.valid === true ? 'INTACT' : 'Checked'}`,
        output: `narrative_status = "${nar.status}"`,
        simpleExplanation:
          'Narrative Drafter retrieves relevant fact-checks from ChromaDB to ground the rebuttal, and every agent write is linked in a tamper-evident SHA-256 chain.',
      });
    }

    const evList = Array.isArray(nar.evidence) ? nar.evidence : [];
    for (const ev of evList) {
      evidenceSources.push({
        title: ev.publisher || 'Fact-Check Source',
        meta: `${ev.published || 'undated'} · ${ev.excerpt || ''}`.trim(),
        url: ev.url || undefined,
      });
    }
    const tl = Array.isArray(orig.timeline) ? orig.timeline : [];
    for (const t of tl.slice(0, 6)) {
      evidenceSources.push({
        title: `${t.outlet || 'Outlet'} (${t.platform || 'source'})`,
        meta: t.timestamp || 'Timestamp not recorded',
        url: t.url || undefined,
      });
      misinfoSources.push({
        sourceName: String(t.outlet || 'Recorded Outlet'),
        detail: `Platform: ${t.platform || 'unknown'}${t.url ? ` (${t.url})` : ''}`,
        severityOrRole: tl.indexOf(t) === 0 ? 'Earliest Origin' : 'Spread Hop',
        timestamp: fmtTime(t.timestamp),
        url: t.url || undefined,
      });
    }
    for (const ev of evList.slice(0, 4)) {
      misinfoSources.push({
        sourceName: String(ev.publisher || 'Fact-Check RAG'),
        detail: String(ev.excerpt || 'Indexed fact-check counter-evidence').slice(0, 95),
        severityOrRole: 'Evidence Source',
        timestamp: String(ev.published || 'Indexed'),
        url: ev.url || undefined,
      });
    }

    // Build inspection charts for investigation / origin / spread
    const curReach = Number(spr.current_reach ?? spr.current_reach_est ?? 0);
    const projUncontained = Number(spr.projected_6h_uncontained ?? 0);
    const projContained = Number(spr.projected_6h_contained ?? 0);
    if (curReach > 0 || projUncontained > 0) {
      inspectionCharts.push({
        kind: 'spread',
        title: 'Deterministic 6-Hour Reach Projection',
        subtitle: `R0 = ${r0 ?? '-'}x | Estimated reduction: ${spr.reduction_pct ?? 0}%`,
        primaryLegend: 'Projected / Observed Reach',
        series: [
          { label: 'Current Reach', value: curReach, tone: 'accent' },
          { label: '6h Contained', value: projContained, tone: 'trust' },
          { label: '6h Uncontained', value: projUncontained, tone: 'alert' },
        ],
      });
    }
    inspectionCharts.push({
      kind: 'screening',
      title: 'Pipeline Risk & Confidence Metrics (%)',
      subtitle: 'Normalized 0-100 indicator profile from executed agents',
      primaryLegend: 'Score (%)',
      series: [
        { label: 'Severity', value: sev !== '—' ? Math.round((Number(sev) / 10) * 100) : 0, tone: 'alert' },
        { label: 'Confidence', value: typeof conf === 'number' ? Math.round(conf * 100) : 0, tone: 'accent' },
        { label: 'Spread Risk', value: typeof risk === 'number' ? Math.round(risk * 100) : 0, tone: 'warn' },
        { label: 'Origin Conf', value: typeof (orig.confidence ?? orig.origin_confidence) === 'number' ? Math.round(Number(orig.confidence ?? orig.origin_confidence) * 100) : 0, tone: 'trust' },
      ],
    });
  }
  // ── CASE 3: Aggregate Analytics / Geography / Trends / Comparisons ──────
  else {
    const noData = r.data_available === false || r.primary?.data_available === false;
    title =
      evidence.toolName === 'get_geographic_analytics'
        ? `TruthLens Geographic Intelligence Report (${scope})`
        : evidence.toolName === 'get_trend_analysis'
        ? `TruthLens Trend Analysis Report (${scope})`
        : evidence.toolName === 'get_time_period_comparison'
        ? `TruthLens Period Comparison Report (${scope})`
        : `TruthLens Analytics Report (${scope})`;

    verdictLabel = noData ? 'No Matching Records' : 'Data-Grounded Summary';
    verdictTone = noData ? 'warn' : 'trust';

    const totalClaims =
      typeof metrics.total_claims === 'number'
        ? metrics.total_claims
        : typeof r.total_in_window === 'number'
        ? r.total_in_window
        : typeof r.matching_count === 'number'
        ? r.matching_count
        : 0;
    const highCrit = metrics.flagged_high_critical ?? 0;
    const approved = metrics.corrections_published ?? 0;
    const underReview = metrics.under_review ?? 0;
    const denom = primary.denominator ?? r.total_stored_claims ?? totalClaims;

    executiveSummary = noData
      ? `TruthLens queried Neo4j and ChromaDB for "${scope}" (${timePeriod}) and found 0 matching records. No national or global statistics were substituted.`
      : `Across ${totalClaims} matching claims in "${scope}" (${timePeriod}, out of ${denom} total stored records), ${highCrit} were flagged High/Critical severity, ${underReview} await human review, and ${approved} corrections have been approved.`;

    keyMetrics.push(
      { label: 'Matched Claims', value: String(totalClaims) },
      { label: 'High / Critical', value: String(highCrit) },
      { label: 'Under Review', value: String(underReview) },
      { label: 'Approved Corrections', value: String(approved) },
    );

    if (typeof metrics.containment_success_rate_pct === 'number') {
      keyMetrics.push({
        label: 'Containment Approval Rate',
        value: `${metrics.containment_success_rate_pct}% (n=${metrics.reviewed_denominator ?? 0})`,
      });
    }
    if (typeof metrics.avg_pipeline_latency_s === 'number') {
      keyMetrics.push({ label: 'Avg Pipeline Latency', value: `${metrics.avg_pipeline_latency_s}s` });
    }
    if (typeof metrics.indexed_fact_check_count === 'number') {
      keyMetrics.push({ label: 'Indexed Evidence Docs', value: String(metrics.indexed_fact_check_count) });
    }
    if (r.trend_direction) {
      keyMetrics.push({ label: 'Trend Direction', value: String(r.trend_direction) });
    }

    pipelineStages.push(
      { id: 'source', label: '1. Neo4j & ChromaDB', detail: `${denom} stored claim(s)`, status: 'executed' },
      { id: 'filter', label: '2. Time & Geo Filter', detail: `${scope} · ${timePeriod}`, status: 'executed' },
      { id: 'aggregate', label: '3. Backend Aggregation', detail: `${totalClaims} matched`, status: totalClaims > 0 ? 'executed' : 'dropped' },
      { id: 'report', label: '4. Grounded Conclusion', detail: verdictLabel, status: 'executed' },
    );

    calculationSteps.push({
      step: 1,
      title: 'Time-Window & Geographic Scope Filtering',
      formula: 'Filter Neo4j claims where timestamp in [now - window, now] AND (explicit_mention OR regional_outlet_proxy)',
      inputs: `Total stored pool=${denom}, Scope="${scope}", Window="${timePeriod}"`,
      output: primary.match_breakdown
        ? `${totalClaims} matched (${primary.match_breakdown.explicit_location_or_global_matches} explicit mentions, ${primary.match_breakdown.regional_outlet_or_language_proxy_matches} regional outlet/language proxies)`
        : `${totalClaims} matching claims`,
      simpleExplanation:
        'TruthLens filters existing Neo4j claims strictly by UTC timestamp and location/outlet rules—never extrapolating local figures from national averages.',
    });

    if (typeof metrics.flagged_high_critical === 'number' || metrics.severity_distribution) {
      const sd = metrics.severity_distribution || {};
      calculationSteps.push({
        step: 2,
        title: 'Severity Distribution & Review Gate Counts',
        formula: 'Critical >= 8, High >= 6, Medium >= 4, Low < 4; Flagged = Critical + High',
        inputs: `Critical=${sd.critical ?? 0}, High=${sd.high ?? 0}, Medium=${sd.medium ?? 0}, Low=${sd.low ?? 0}`,
        output: `Flagged High/Critical = ${highCrit} (${totalClaims > 0 ? Math.round((highCrit / totalClaims) * 100) : 0}% of matched)`,
        simpleExplanation:
          'Every claim’s 1–10 severity score from the Claim Detector is grouped into four bands to surface urgent threats.',
      });
    }

    if (typeof r.first_half_count === 'number' && typeof r.second_half_count === 'number') {
      calculationSteps.push({
        step: calculationSteps.length + 1,
        title: 'Time-Bucketed Trend Direction',
        formula: 'Compare first_half bucket sum vs second_half bucket sum across window',
        inputs: `First half=${r.first_half_count}, Second half=${r.second_half_count}`,
        output: `trend_direction = "${r.trend_direction}"`,
        simpleExplanation:
          'Claims are placed into equal time buckets matching the TruthLens Dashboard chart; comparing the recent half against the earlier half determines whether volume is increasing, decreasing, or stable.',
      });
    }

    if (r.comparison) {
      const comp = r.comparison;
      calculationSteps.push({
        step: calculationSteps.length + 1,
        title: 'Regional Comparison Calculation',
        formula: 'delta = primary.sample_size - comparison.sample_size',
        inputs: `${primary.region}=${primary.sample_size} vs ${comp.region}=${comp.sample_size}`,
        output: `Difference = ${r.delta?.claim_count_diff ?? 0} claims (Comparable=${Boolean(r.comparable)})`,
        simpleExplanation:
          comp.data_available
            ? 'Both regions use identical filtering rules and denominators for an apples-to-apples comparison.'
            : `No matching records were found for ${comp.region} in this window, so TruthLens reports zero instead of estimating.`,
      });
    }

    if (r.period_a && r.period_b) {
      const a = r.period_a.metrics?.total_claims ?? 0;
      const b = r.period_b.metrics?.total_claims ?? 0;
      calculationSteps.push({
        step: calculationSteps.length + 1,
        title: 'Period-over-Period Delta',
        formula: 'pct_change = ((period_a - period_b) / period_b) * 100',
        inputs: `${r.period_a.window?.time_period}=${a} vs ${r.period_b.window?.time_period}=${b}`,
        output: `Diff=${r.delta?.total_claims_diff ?? 0} (${r.delta?.total_claims_pct_change ?? 'N/A'}%)`,
        simpleExplanation:
          'Compares claim volume across two back-to-back windows using identical geographic rules.',
      });
    }

    const topClaims = Array.isArray(r.top_claims)
      ? r.top_claims
      : Array.isArray(primary.top_claims)
      ? primary.top_claims
      : Array.isArray(r.claims)
      ? r.claims
      : [];
    for (const tc of topClaims.slice(0, 6)) {
      evidenceSources.push({
        title: tc.claim || tc.id || 'Tracked Claim',
        meta: `Severity ${tc.severity_score ?? '—'}/10 · ${tc.category || 'other'} · ${tc.post_source || tc.platform || 'source'} · ${tc.review_status || 'pending'}`,
      });
      misinfoSources.push({
        sourceName: String(tc.origin_source || tc.post_source || tc.platform || 'Ingested Feed'),
        detail: String(tc.claim || tc.id || 'Tracked Claim').slice(0, 95),
        severityOrRole: `Sev ${tc.severity_score ?? '-'}/10 | ${tc.category || 'other'}`,
        timestamp: fmtTime(tc.created_at || tc.timestamp),
      });
    }

    // Build real backend inspection charts for aggregate / trend / comparison queries
    const rawBuckets = Array.isArray(r.buckets)
      ? r.buckets
      : Array.isArray(primary.buckets)
      ? primary.buckets
      : [];
    if (rawBuckets.length > 0) {
      inspectionCharts.push({
        kind: 'trend',
        title: `Observed Misinformation Trend (${timePeriod})`,
        subtitle: `Direction: ${r.trend_direction || 'observed'} | Scope: ${scope}`,
        primaryLegend: 'Total Claims',
        secondaryLegend: 'High / Critical',
        series: rawBuckets.slice(-10).map((b: any) => ({
          label: String(b.label || b.day || b.date || '').slice(0, 10),
          value: Number(b.count ?? b.total ?? 0),
          secondaryValue: typeof b.high_critical_count === 'number' ? b.high_critical_count : undefined,
          tone: 'accent',
        })),
      });
    } else if (r.comparison) {
      const comp = r.comparison;
      inspectionCharts.push({
        kind: 'comparison',
        title: 'Regional Activity Comparison',
        subtitle: `${primary.region} vs ${comp.region} (${timePeriod})`,
        primaryLegend: 'Matched Claims',
        secondaryLegend: 'High / Critical',
        series: [
          {
            label: String(primary.region || 'Primary').slice(0, 14),
            value: Number(primary.sample_size ?? totalClaims ?? 0),
            secondaryValue: Number(metrics.flagged_high_critical ?? 0),
            tone: 'accent',
          },
          {
            label: String(comp.region || 'Comparison').slice(0, 14),
            value: Number(comp.sample_size ?? comp.metrics?.total_claims ?? 0),
            secondaryValue: Number(comp.metrics?.flagged_high_critical ?? 0),
            tone: 'warn',
          },
        ],
      });
    } else if (r.period_a && r.period_b) {
      inspectionCharts.push({
        kind: 'comparison',
        title: 'Time-Period Activity Comparison',
        subtitle: `${r.period_a.window?.time_period || 'Period A'} vs ${r.period_b.window?.time_period || 'Period B'}`,
        primaryLegend: 'Total Claims',
        secondaryLegend: 'High / Critical',
        series: [
          {
            label: String(r.period_a.window?.time_period || 'Current').slice(0, 14),
            value: Number(r.period_a.metrics?.total_claims ?? 0),
            secondaryValue: Number(r.period_a.metrics?.flagged_high_critical ?? 0),
            tone: 'accent',
          },
          {
            label: String(r.period_b.window?.time_period || 'Previous').slice(0, 14),
            value: Number(r.period_b.metrics?.total_claims ?? 0),
            secondaryValue: Number(r.period_b.metrics?.flagged_high_critical ?? 0),
            tone: 'warn',
          },
        ],
      });
    } else {
      inspectionCharts.push({
        kind: 'comparison',
        title: `Scope Coverage Inspection (${scope})`,
        subtitle: `Matched claims vs total stored Neo4j pool (${timePeriod})`,
        primaryLegend: 'Claim Count',
        series: [
          { label: 'Stored Pool', value: Number(denom || 0), tone: 'muted' },
          { label: 'Matched Scope', value: Number(totalClaims || 0), tone: 'accent' },
          { label: 'High/Critical', value: Number(highCrit || 0), tone: 'alert' },
          { label: 'Approved', value: Number(approved || 0), tone: 'trust' },
        ],
      });
    }

    const sd = metrics.severity_distribution;
    if (sd && typeof sd === 'object') {
      inspectionCharts.push({
        kind: 'severity',
        title: 'Claim Severity Distribution',
        subtitle: 'Breakdown by Claim Detector 1-10 harm bands',
        primaryLegend: 'Claims by Severity',
        series: [
          { label: 'Critical (8-10)', value: Number(sd.critical ?? 0), tone: 'alert' },
          { label: 'High (6-7)', value: Number(sd.high ?? 0), tone: 'warn' },
          { label: 'Medium (4-5)', value: Number(sd.medium ?? 0), tone: 'accent' },
          { label: 'Low (1-3)', value: Number(sd.low ?? 0), tone: 'trust' },
        ],
      });
    }
  }

  return {
    reportId,
    title,
    generatedAt: now.toLocaleString(),
    toolName: evidence.toolName,
    scope,
    timePeriod,
    dataFreshness: freshness,
    verdictLabel,
    verdictTone,
    executiveSummary,
    assistantConclusion,
    keyMetrics,
    pipelineStages,
    calculationSteps,
    evidenceSources,
    inspectionCharts,
    misinfoSources,
    limitations: Array.from(new Set(limitations)),
    dataSource: String(r.data_source || 'Neo4j (:Claim, :Review, :AuditEvent) + ChromaDB (misinformation_knowledge)'),
  };
}
