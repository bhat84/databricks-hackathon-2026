import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Button,
  Input,
  Skeleton,
} from '@databricks/appkit-ui/react';
import { useState, useEffect } from 'react';
import { ChevronDown, ChevronUp, MapPin, ShieldCheck } from 'lucide-react';

interface Assessment {
  id: number;
  rank: number;
  facilityName: string;
  city: string;
  stateCode: string;
  region: string;
  facilityType: string;
  capability: string;
  evidenceSignal: string;
  effectiveSignal: string;
  effectiveSignalLabel: string;
  trustScore: number;
  assessmentSummary: string;
  overrideSignal: string | null;
  overrideNote: string | null;
  reviewerName: string | null;
  updatedAt: string;
  citationCount: number;
}

interface Citation {
  id: number;
  sourceTitle: string;
  sourceType: string;
  sourceExcerpt: string;
  sourceUrl: string | null;
  evidenceSignal: string;
  evidenceSignalLabel: string;
}

interface MetadataResponse {
  capabilities: string[];
  regions: string[];
  totalFacilities: number;
  totalFacilitiesInView?: number;
}

interface FacilityOption {
  id: number;
  name: string;
  city: string;
  stateCode: string;
  region: string;
  locationLabel: string;
}

const STATE_CODE_TO_NAME: Record<string, string> = {
  AN: 'Andaman and Nicobar Islands',
  AP: 'Andhra Pradesh',
  AR: 'Arunachal Pradesh',
  AS: 'Assam',
  BR: 'Bihar',
  CH: 'Chandigarh',
  CG: 'Chhattisgarh',
  DL: 'Delhi',
  GA: 'Goa',
  GJ: 'Gujarat',
  HR: 'Haryana',
  HP: 'Himachal Pradesh',
  JK: 'Jammu and Kashmir',
  JH: 'Jharkhand',
  KA: 'Karnataka',
  KL: 'Kerala',
  LA: 'Ladakh',
  MP: 'Madhya Pradesh',
  MH: 'Maharashtra',
  MN: 'Manipur',
  ML: 'Meghalaya',
  MZ: 'Mizoram',
  NL: 'Nagaland',
  OD: 'Odisha',
  PY: 'Puducherry',
  PB: 'Punjab',
  RJ: 'Rajasthan',
  SK: 'Sikkim',
  TN: 'Tamil Nadu',
  TG: 'Telangana',
  TR: 'Tripura',
  UP: 'Uttar Pradesh',
  UK: 'Uttarakhand',
  WB: 'West Bengal',
};

const STATE_NAME_TO_CODE: Record<string, string> = Object.fromEntries(
  Object.entries(STATE_CODE_TO_NAME).map(([code, fullName]) => [fullName.toUpperCase(), code]),
);

STATE_NAME_TO_CODE['JAMMU & KASHMIR'] = 'JK';
STATE_NAME_TO_CODE['ORISSA'] = 'OD';

function normalizeStateCode(rawState: string) {
  const trimmed = rawState.trim();
  if (!trimmed) {
    return 'NA';
  }

  const codeInParens = trimmed.match(/\(([A-Za-z]{2})\)\s*$/);
  if (codeInParens) {
    return codeInParens[1].toUpperCase();
  }

  const upper = trimmed.toUpperCase();
  if (STATE_CODE_TO_NAME[upper]) {
    return upper;
  }

  if (STATE_NAME_TO_CODE[upper]) {
    return STATE_NAME_TO_CODE[upper];
  }

  return upper;
}

function stateLabelWithCode(stateCode: string) {
  const normalizedCode = normalizeStateCode(stateCode);
  const fullName = STATE_CODE_TO_NAME[normalizedCode];
  if (fullName) {
    return `${fullName} (${normalizedCode})`;
  }

  return normalizedCode === 'NA' ? 'Unknown state (NA)' : `Unknown state (${normalizedCode})`;
}

function clampTrustScore(score: number) {
  return Math.min(100, Math.max(0, score));
}

function trustScoreColor(score: number) {
  const clamped = clampTrustScore(score);
  const ratio = clamped / 100;

  const red = Math.round(220 + (20 - 220) * ratio);
  const green = Math.round(38 + (83 - 38) * ratio);
  const blue = Math.round(38 + (45 - 38) * ratio);

  return `rgb(${red}, ${green}, ${blue})`;
}

function trustScoreGradient(score: number) {
  const clamped = clampTrustScore(score);
  const endColor = trustScoreColor(clamped);
  return `linear-gradient(90deg, #dc2626 0%, #f97316 35%, #84cc16 68%, ${endColor} 100%)`;
}

export function LakebasePage() {
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [capabilities, setCapabilities] = useState<string[]>([]);
  const [regions, setRegions] = useState<string[]>([]);
  const [selectedCapability, setSelectedCapability] = useState('');
  const [selectedRegion, setSelectedRegion] = useState('All regions');
  const [selectedStateCode, setSelectedStateCode] = useState('All states');
  const [selectedCity, setSelectedCity] = useState('All cities');
  const [selectedFacilityId, setSelectedFacilityId] = useState('');
  const [facilitySearchTerm, setFacilitySearchTerm] = useState('');
  const [showFacilitySuggestions, setShowFacilitySuggestions] = useState(false);
  const [facilityOptions, setFacilityOptions] = useState<FacilityOption[]>([]);
  const [expandedAssessmentId, setExpandedAssessmentId] = useState<number | null>(null);
  const [citationsByAssessment, setCitationsByAssessment] = useState<Record<number, Citation[]>>({});
  const [overrideSignal, setOverrideSignal] = useState<Record<number, string>>({});
  const [overrideNotes, setOverrideNotes] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);
  const [metaLoading, setMetaLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingAssessmentId, setSavingAssessmentId] = useState<number | null>(null);
  const [loadingCitationsId, setLoadingCitationsId] = useState<number | null>(null);
  const [totalFacilities, setTotalFacilities] = useState(0);

  useEffect(() => {
    fetch('/api/lakebase/meta')
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to fetch metadata: ${res.statusText}`);
        return res.json() as Promise<MetadataResponse>;
      })
      .then((data) => {
        setCapabilities(data.capabilities);
        setRegions(['All regions', ...data.regions]);
        setTotalFacilities(data.totalFacilities);
        setSelectedCapability((current) => current || data.capabilities[0] || '');
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load metadata'))
      .finally(() => setMetaLoading(false));
  }, []);

  useEffect(() => {
    if (!selectedCapability) {
      return;
    }

    const controller = new AbortController();
    setLoading(true);

    const params = new URLSearchParams({ capability: selectedCapability });
    if (selectedRegion !== 'All regions') {
      params.set('region', selectedRegion);
    }
    if (selectedStateCode !== 'All states') {
      params.set('stateCode', selectedStateCode);
    }
    if (selectedCity !== 'All cities') {
      params.set('city', selectedCity);
    }
    if (selectedFacilityId) {
      params.set('facilityId', selectedFacilityId);
    }

    fetch(`/api/lakebase/assessments?${params.toString()}`, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to fetch assessments: ${res.statusText}`);
        return res.json() as Promise<Assessment[]>;
      })
      .then((data) => {
        setAssessments(data);
        setError(null);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        setError(err instanceof Error ? err.message : 'Failed to load assessments');
      })
      .finally(() => setLoading(false));

    return () => controller.abort();
  }, [selectedCapability, selectedRegion, selectedStateCode, selectedCity, selectedFacilityId]);

  useEffect(() => {
    if (!selectedCapability) {
      return;
    }

    const controller = new AbortController();
    const params = new URLSearchParams({ capability: selectedCapability });
    if (selectedRegion !== 'All regions') {
      params.set('region', selectedRegion);
    }

    fetch(`/api/lakebase/facilities?${params.toString()}`, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to fetch facilities: ${res.statusText}`);
        return res.json() as Promise<FacilityOption[]>;
      })
      .then((data) => {
        setFacilityOptions(data);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        setError(err instanceof Error ? err.message : 'Failed to load facilities');
      });

    return () => controller.abort();
  }, [selectedCapability, selectedRegion]);

  useEffect(() => {
    setSelectedStateCode('All states');
    setSelectedCity('All cities');
    setSelectedFacilityId('');
    setFacilitySearchTerm('');
    setShowFacilitySuggestions(false);
  }, [selectedCapability, selectedRegion]);

  const stateOptions = Array.from(
    new Set(facilityOptions.map((facility) => normalizeStateCode(facility.stateCode))),
  ).sort((a, b) =>
    stateLabelWithCode(a).localeCompare(stateLabelWithCode(b)),
  );
  const cityOptions = Array.from(
    new Set(
      facilityOptions
        .filter(
          (facility) => selectedStateCode === 'All states' || normalizeStateCode(facility.stateCode) === selectedStateCode,
        )
        .map((facility) => facility.city),
    ),
  ).sort();
  const visibleFacilityOptions = facilityOptions.filter(
    (facility) =>
      (selectedStateCode === 'All states' || normalizeStateCode(facility.stateCode) === selectedStateCode)
      && (selectedCity === 'All cities' || facility.city === selectedCity),
  );
  const facilitySuggestions = visibleFacilityOptions
    .filter((facility) => {
      if (!facilitySearchTerm.trim()) {
        return true;
      }

      const query = facilitySearchTerm.trim().toLowerCase();
      const searchableText = `${facility.name} ${facility.city} ${facility.stateCode}`.toLowerCase();
      return searchableText.includes(query);
    })
    .slice(0, 12);

  const signalToneClasses: Record<string, string> = {
    strong: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    partial: 'border-amber-200 bg-amber-50 text-amber-700',
    weak: 'border-rose-200 bg-rose-50 text-rose-700',
    none: 'border-slate-200 bg-slate-100 text-slate-700',
  };

  const loadCitations = async (assessmentId: number) => {
    if (citationsByAssessment[assessmentId]) {
      return;
    }

    setLoadingCitationsId(assessmentId);
    try {
      const res = await fetch(`/api/lakebase/assessments/${assessmentId}/citations`);
      if (!res.ok) throw new Error(`Failed to load citations: ${res.statusText}`);
      const citations = (await res.json()) as Citation[];
      setCitationsByAssessment((prev) => ({ ...prev, [assessmentId]: citations }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load citations');
    } finally {
      setLoadingCitationsId(null);
    }
  };

  const toggleExpanded = async (assessment: Assessment) => {
    const nextExpandedId = expandedAssessmentId === assessment.id ? null : assessment.id;
    setExpandedAssessmentId(nextExpandedId);

    if (nextExpandedId !== null) {
      setOverrideSignal((prev) => ({
        ...prev,
        [assessment.id]: prev[assessment.id] ?? assessment.overrideSignal ?? assessment.evidenceSignal,
      }));
      setOverrideNotes((prev) => ({
        ...prev,
        [assessment.id]: prev[assessment.id] ?? assessment.overrideNote ?? '',
      }));
      await loadCitations(assessment.id);
    }
  };

  const saveOverride = async (assessment: Assessment) => {
    setSavingAssessmentId(assessment.id);

    try {
      const res = await fetch(`/api/lakebase/assessments/${assessment.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          overrideSignal: overrideSignal[assessment.id] ?? assessment.evidenceSignal,
          overrideNote: (overrideNotes[assessment.id] ?? '').trim() || null,
          reviewerName: 'Planner override',
        }),
      });

      if (!res.ok) throw new Error(`Failed to update assessment: ${res.statusText}`);
      const updated = (await res.json()) as Assessment;
      setAssessments((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update assessment');
    } finally {
      setSavingAssessmentId(null);
    }
  };

  const signalRank: Record<string, number> = {
    none: 0,
    weak: 1,
    partial: 2,
    strong: 3,
  };
  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  const increasedThisMonth = assessments.filter((assessment) => {
    if (!assessment.overrideNote || !assessment.overrideSignal) {
      return false;
    }

    const updatedAtMs = Date.parse(assessment.updatedAt);
    if (Number.isNaN(updatedAtMs)) {
      return false;
    }

    const daysSinceUpdate = (now - updatedAtMs) / dayMs;
    if (daysSinceUpdate < 0 || daysSinceUpdate > 30) {
      return false;
    }

    const fromRank = signalRank[assessment.evidenceSignal] ?? 0;
    const toRank = signalRank[assessment.overrideSignal] ?? 0;
    return toRank > fromRank;
  }).length;
  const decreasedLastMonth = assessments.filter((assessment) => {
    if (!assessment.overrideNote || !assessment.overrideSignal) {
      return false;
    }

    const updatedAtMs = Date.parse(assessment.updatedAt);
    if (Number.isNaN(updatedAtMs)) {
      return false;
    }

    const daysSinceUpdate = (now - updatedAtMs) / dayMs;
    if (daysSinceUpdate <= 30 || daysSinceUpdate > 60) {
      return false;
    }

    const fromRank = signalRank[assessment.evidenceSignal] ?? 0;
    const toRank = signalRank[assessment.overrideSignal] ?? 0;
    return toRank < fromRank;
  }).length;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <section className="grid gap-4 lg:grid-cols-[1.45fr_0.9fr]">
        <Card className="overflow-hidden border-none bg-[radial-gradient(circle_at_top_left,rgba(255,54,33,0.24),transparent_32%),linear-gradient(135deg,#0b2026,#14343e)] text-white shadow-[0_24px_80px_rgba(11,32,38,0.18)]">
          <CardHeader className="space-y-4 pb-4">
            <div className="inline-flex w-fit rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.18em] text-white/70">
              Care review
            </div>
            <div className="space-y-3">
              <CardTitle className="text-3xl font-semibold tracking-tight text-white md:text-4xl">
                Find the right care facility for you.
              </CardTitle>
              <p className="max-w-2xl text-sm leading-7 text-white/78 md:text-base">
                Narrow the view by service area and region, review supporting references, and add planning notes when a human decision is needed.
              </p>
            </div>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-3">
            <div className="rounded-2xl border border-white/10 bg-white/8 p-4">
              <p className="text-xs uppercase tracking-[0.22em] text-white/55">Shown right now</p>
              <p className="mt-3 text-3xl font-semibold text-white">{loading ? '...' : assessments.length}</p>
              <p className="mt-2 text-sm text-white/65">Out of {totalFacilities} source facilities after quality checks.</p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/8 p-4">
              <p className="text-xs uppercase tracking-[0.22em] text-white/55">This month</p>
              <p className="mt-3 text-3xl font-semibold text-white">{loading ? '...' : `${increasedThisMonth} users`}</p>
              <p className="mt-2 text-sm text-white/65">increased their confidence in a facility this month.</p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/8 p-4">
              <p className="text-xs uppercase tracking-[0.22em] text-white/55">Last month</p>
              <p className="mt-3 text-3xl font-semibold text-white">{loading ? '...' : `${decreasedLastMonth} users`}</p>
              <p className="mt-2 text-sm text-white/65">decreased their confidence after a follow-up visit last month.</p>
            </div>
          </CardContent>
        </Card>

        <Card className="border-border/70 bg-white/92 shadow-sm">
          <CardHeader>
            <CardTitle>Refine your view</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid gap-4">
              <label className="grid gap-2 text-sm font-medium text-slate-700">
                Capability
                <select
                  aria-label="Capability filter"
                  value={selectedCapability}
                  onChange={(event) => setSelectedCapability(event.target.value)}
                  className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 shadow-sm outline-none transition focus:border-[#ff3621] focus:ring-2 focus:ring-[#ff3621]/15"
                  disabled={metaLoading || capabilities.length === 0}
                >
                  {capabilities.map((capability) => (
                    <option key={capability} value={capability}>
                      {capability}
                    </option>
                  ))}
                </select>
              </label>

              <label className="grid gap-2 text-sm font-medium text-slate-700">
                Region
                <select
                  aria-label="Region filter"
                  value={selectedRegion}
                  onChange={(event) => setSelectedRegion(event.target.value)}
                  className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 shadow-sm outline-none transition focus:border-[#ff3621] focus:ring-2 focus:ring-[#ff3621]/15"
                  disabled={metaLoading || regions.length === 0}
                >
                  {regions.map((region) => (
                    <option key={region} value={region}>
                      {region}
                    </option>
                  ))}
                </select>
              </label>

              <label className="grid gap-2 text-sm font-medium text-slate-700">
                State
                <select
                  aria-label="State filter"
                  value={selectedStateCode}
                  onChange={(event) => {
                    setSelectedStateCode(event.target.value);
                    setSelectedCity('All cities');
                    setSelectedFacilityId('');
                    setFacilitySearchTerm('');
                    setShowFacilitySuggestions(false);
                  }}
                  className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 shadow-sm outline-none transition focus:border-[#ff3621] focus:ring-2 focus:ring-[#ff3621]/15"
                  disabled={metaLoading || facilityOptions.length === 0}
                >
                  <option value="All states">All states</option>
                  {stateOptions.map((stateCode) => (
                    <option key={stateCode} value={stateCode}>
                      {stateLabelWithCode(stateCode)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="grid gap-2 text-sm font-medium text-slate-700">
                City
                <select
                  aria-label="City filter"
                  value={selectedCity}
                  onChange={(event) => {
                    setSelectedCity(event.target.value);
                    setSelectedFacilityId('');
                    setFacilitySearchTerm('');
                    setShowFacilitySuggestions(false);
                  }}
                  className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 shadow-sm outline-none transition focus:border-[#ff3621] focus:ring-2 focus:ring-[#ff3621]/15"
                  disabled={metaLoading || cityOptions.length === 0}
                >
                  <option value="All cities">All cities</option>
                  {cityOptions.map((city) => (
                    <option key={city} value={city}>
                      {city}
                    </option>
                  ))}
                </select>
              </label>

              <label className="grid gap-2 text-sm font-medium text-slate-700">
                Facility search
                <Input
                  aria-label="Facility search"
                  value={facilitySearchTerm}
                  placeholder="Type facility name, city, or state"
                  onFocus={() => setShowFacilitySuggestions(true)}
                  onBlur={() => {
                    setTimeout(() => setShowFacilitySuggestions(false), 120);
                  }}
                  onChange={(event) => {
                    const next = event.target.value;
                    setFacilitySearchTerm(next);
                    setShowFacilitySuggestions(true);
                    if (!next.trim()) {
                      setSelectedFacilityId('');
                    }
                  }}
                  className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 shadow-sm outline-none transition focus:border-[#ff3621] focus:ring-2 focus:ring-[#ff3621]/15"
                  disabled={metaLoading || visibleFacilityOptions.length === 0}
                />

                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>
                    {selectedFacilityId
                      ? `Selected facility id: ${selectedFacilityId}`
                      : 'No specific facility selected (showing all)'}
                  </span>
                  {selectedFacilityId && (
                    <button
                      type="button"
                      className="font-semibold text-[#ff3621]"
                      onClick={() => {
                        setSelectedFacilityId('');
                        setFacilitySearchTerm('');
                        setShowFacilitySuggestions(false);
                      }}
                    >
                      Clear
                    </button>
                  )}
                </div>

                {showFacilitySuggestions && visibleFacilityOptions.length > 0 && (
                  <div className="max-h-48 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1">
                    {facilitySuggestions.length === 0 && (
                      <p className="px-3 py-2 text-xs text-slate-500">No facility matches this search.</p>
                    )}
                    {facilitySuggestions.map((facility) => (
                      <button
                        key={facility.id}
                        type="button"
                        className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => {
                          setSelectedFacilityId(String(facility.id));
                          setFacilitySearchTerm(`${facility.name} - ${facility.locationLabel}`);
                          setShowFacilitySuggestions(false);
                        }}
                      >
                        <span className="truncate pr-3">{facility.name}</span>
                        <span className="shrink-0 text-xs text-slate-500">
                          {facility.city}, {stateLabelWithCode(facility.stateCode)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </label>
            </div>

            <div className="rounded-2xl border border-[#ffded8] bg-[#fff7f5] p-4 text-sm leading-6 text-slate-700">
              <p className="font-semibold text-[#0b2026]">How to read confidence</p>
              <p className="mt-2">High confidence means the facility has strong supporting signs. Medium confidence means there is useful but incomplete information. Low confidence suggests gaps or mixed signals. No claim means there is not enough support for that service area.</p>
            </div>
          </CardContent>
        </Card>
      </section>

      <Card className="border-border/70 bg-white/92 shadow-sm">
        <CardHeader>
          <CardTitle>Facility highlights</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="mb-6 text-sm text-muted-foreground">
            Facilities are ranked for your selected filters. Open any row to review references and capture team notes.
          </p>

          {error && (
            <div className="mb-4 rounded-2xl border border-rose-200 bg-rose-50 p-3 text-rose-700">
              {error}
            </div>
          )}

          {(metaLoading || loading) && (
            <div className="space-y-4">
              {Array.from({ length: 4 }, (_, i) => (
                <div key={`skeleton-${i}`} className="rounded-3xl border border-slate-100 p-5">
                  <div className="flex items-center justify-between gap-4">
                    <div className="space-y-3">
                      <Skeleton className="h-4 w-48" />
                      <Skeleton className="h-4 w-28" />
                    </div>
                    <Skeleton className="h-10 w-24 rounded-full" />
                  </div>
                  <Skeleton className="mt-4 h-4 w-full" />
                  <Skeleton className="mt-2 h-4 w-5/6" />
                </div>
              ))}
            </div>
          )}

          {!loading && !metaLoading && assessments.length === 0 && (
            <div className="rounded-3xl border border-dashed border-slate-200 bg-slate-50 p-8 text-center">
              <p className="text-lg font-semibold text-slate-800">No facilities match this slice.</p>
              <p className="mt-2 text-sm text-slate-600">Try a different capability or widen the region filter.</p>
            </div>
          )}

          {!loading && assessments.length > 0 && (
            <div className="space-y-4">
              {assessments.map((assessment) => {
                const isExpanded = expandedAssessmentId === assessment.id;
                const citations = citationsByAssessment[assessment.id] ?? [];
                const selectedSignal = overrideSignal[assessment.id] ?? assessment.overrideSignal ?? assessment.evidenceSignal;
                const note = overrideNotes[assessment.id] ?? assessment.overrideNote ?? '';
                const normalizedTrustScore = clampTrustScore(assessment.trustScore);

                return (
                <div
                  key={assessment.id}
                  className="overflow-hidden rounded-[1.75rem] border border-slate-200 bg-white shadow-sm transition hover:shadow-md"
                >
                  <div className="grid gap-5 p-5 lg:grid-cols-[1.2fr_0.8fr]">
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-start gap-3">
                        <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0b2026] text-sm font-semibold text-white">
                          #{assessment.rank}
                        </div>
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-xl font-semibold text-slate-900">{assessment.facilityName}</h3>
                            <span className={`inline-flex rounded-full border px-3 py-1 text-xs font-semibold ${signalToneClasses[assessment.effectiveSignal]}`}>
                              {assessment.effectiveSignalLabel}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-3 text-sm text-slate-500">
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="h-4 w-4" />
                              {assessment.city}, {stateLabelWithCode(assessment.stateCode)}
                            </span>
                            <span>{assessment.region}</span>
                            <span>{assessment.facilityType}</span>
                          </div>
                        </div>
                      </div>

                      <div className="grid gap-3 md:grid-cols-[0.9fr_1.1fr]">
                        <div className="rounded-2xl bg-[#f9f7f4] p-4">
                          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">Trust score</p>
                          <div className="mt-3 flex items-end gap-3">
                            <span className="text-4xl font-semibold text-[#0b2026]">{assessment.trustScore}</span>
                            <span className="pb-1 text-sm text-slate-500">/ 100</span>
                          </div>
                          <div
                            className="mt-3 h-2 rounded-full"
                            style={{ background: 'linear-gradient(90deg, #fee2e2 0%, #fef3c7 45%, #dcfce7 100%)' }}
                          >
                            <div
                              className="h-2 rounded-full transition-[width] duration-500 ease-out"
                              style={{
                                width: `${normalizedTrustScore}%`,
                                background: trustScoreGradient(normalizedTrustScore),
                              }}
                            />
                          </div>
                        </div>

                        <div className="rounded-2xl border border-slate-200 p-4">
                          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">Assessment summary</p>
                          <p className="mt-3 text-sm leading-7 text-slate-700">{assessment.assessmentSummary}</p>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col gap-4 rounded-[1.5rem] bg-slate-50 p-4">
                      <div className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4">
                        <div className="flex items-center justify-between gap-3">
                          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">Evidence packet</p>
                          <span className="text-sm font-medium text-slate-700">{assessment.citationCount} citations</span>
                        </div>
                        <p className="text-sm leading-6 text-slate-600">Service area: {assessment.capability}. Last updated {new Date(assessment.updatedAt).toLocaleDateString()}.</p>
                      </div>

                      <div className="grid gap-2 rounded-2xl border border-slate-200 bg-white p-4">
                        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">Next step</p>
                        <p className="text-sm leading-6 text-slate-600">Open details to review references and add a note if your team wants to adjust the confidence level.</p>
                      </div>

                      <Button
                        variant="outline"
                        className="h-11 rounded-xl border-[#0b2026]/15 bg-white text-[#0b2026] hover:bg-[#eeede9]"
                        onClick={() => void toggleExpanded(assessment)}
                      >
                        {isExpanded ? 'Hide details' : 'View details'}
                        {isExpanded ? <ChevronUp className="ml-2 h-4 w-4" /> : <ChevronDown className="ml-2 h-4 w-4" />}
                      </Button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="border-t border-slate-200 bg-[#fcfbfa] px-5 py-5">
                      <div className="grid gap-5 lg:grid-cols-[1.1fr_0.9fr]">
                        <div className="space-y-4">
                          <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                            <ShieldCheck className="h-4 w-4 text-[#ff3621]" />
                            Supporting references
                          </div>
                          {loadingCitationsId === assessment.id && (
                            <div className="space-y-3">
                              <Skeleton className="h-20 w-full rounded-3xl" />
                              <Skeleton className="h-20 w-full rounded-3xl" />
                            </div>
                          )}
                          {loadingCitationsId !== assessment.id && citations.length === 0 && (
                            <div className="rounded-3xl border border-dashed border-slate-200 bg-white p-5 text-sm text-slate-600">
                              No citations are attached to this assessment yet.
                            </div>
                          )}
                          {loadingCitationsId !== assessment.id && citations.length > 0 && (
                            <div className="space-y-3">
                              {citations.map((citation) => (
                                <div key={citation.id} className="rounded-3xl border border-slate-200 bg-white p-4">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <h4 className="text-sm font-semibold text-slate-900">{citation.sourceTitle}</h4>
                                    <span className={`inline-flex rounded-full border px-2.5 py-1 text-[0.7rem] font-semibold ${signalToneClasses[citation.evidenceSignal]}`}>
                                      {citation.evidenceSignalLabel}
                                    </span>
                                  </div>
                                  <p className="mt-2 text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">{citation.sourceType}</p>
                                  <p className="mt-3 text-sm leading-7 text-slate-700">{citation.sourceExcerpt}</p>
                                  {citation.sourceUrl && (
                                    <a className="mt-3 inline-flex text-sm font-medium text-[#ff3621] underline-offset-4 hover:underline" href={citation.sourceUrl} target="_blank" rel="noreferrer">
                                      Open source
                                    </a>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="space-y-4 rounded-[1.5rem] border border-slate-200 bg-white p-5">
                          <div>
                            <p className="text-sm font-semibold text-slate-900">Reviewer note</p>
                            <p className="mt-2 text-sm leading-6 text-slate-600">Capture your team decision while keeping the original confidence context.</p>
                          </div>

                          <label className="grid gap-2 text-sm font-medium text-slate-700">
                            Confidence level
                            <select
                              aria-label={`Confidence level for ${assessment.facilityName}`}
                              value={selectedSignal}
                              onChange={(event) =>
                                setOverrideSignal((prev) => ({ ...prev, [assessment.id]: event.target.value }))
                              }
                              className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 shadow-sm outline-none transition focus:border-[#ff3621] focus:ring-2 focus:ring-[#ff3621]/15"
                            >
                              <option value="strong">Strong evidence</option>
                              <option value="partial">Partial evidence</option>
                              <option value="weak">Weak or suspicious evidence</option>
                              <option value="none">No claim</option>
                            </select>
                          </label>

                          <label className="grid gap-2 text-sm font-medium text-slate-700">
                            Planning note
                            <textarea
                              aria-label={`Planning note for ${assessment.facilityName}`}
                              value={note}
                              onChange={(event) =>
                                setOverrideNotes((prev) => ({ ...prev, [assessment.id]: event.target.value }))
                              }
                              className="min-h-32 rounded-2xl border border-slate-200 px-3 py-3 text-sm text-slate-800 shadow-sm outline-none transition focus:border-[#ff3621] focus:ring-2 focus:ring-[#ff3621]/15"
                              placeholder="Add context on why this should stay, rise, or lower in confidence."
                            />
                          </label>

                          <div className="grid gap-3 rounded-2xl bg-[#f9f7f4] p-4 text-sm text-slate-600">
                            <p>
                              Current confidence: <span className="font-semibold text-slate-900">{assessment.effectiveSignalLabel}</span>
                            </p>
                            {assessment.overrideNote && (
                              <p>
                                Existing note: <span className="font-semibold text-slate-900">{assessment.overrideNote}</span>
                              </p>
                            )}
                          </div>

                          <div className="flex items-center gap-3">
                            <Button
                              className="bg-[#ff3621] text-white hover:bg-[#e52c18]"
                              onClick={() => void saveOverride(assessment)}
                              disabled={savingAssessmentId === assessment.id}
                            >
                              {savingAssessmentId === assessment.id ? 'Saving...' : 'Save note'}
                            </Button>
                            <Input readOnly value={assessment.reviewerName ?? 'No reviewer yet'} aria-label={`Reviewer for ${assessment.facilityName}`} />
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
