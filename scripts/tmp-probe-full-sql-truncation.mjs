import https from 'node:https';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { WorkspaceClient } from '@databricks/sdk-experimental';

const warehouseId = process.env.DATABRICKS_WAREHOUSE_ID;
if (!warehouseId) throw new Error('DATABRICKS_WAREHOUSE_ID is required');

const cityAliasesPath = resolve('scripts/cityAliases.json');
const cityAliasesData = JSON.parse(readFileSync(cityAliasesPath, 'utf8'));
const cityAliases = cityAliasesData.cityAliases;

const buildCityCaseStatement = () => {
  const cases = Object.entries(cityAliases)
    .map(([alias, canonical]) => `WHEN upper(trim(coalesce(address_city, ''))) = '${alias}' THEN '${canonical}'`)
    .join('\n      ');
  return `CASE\n      ${cases}\n      ELSE NULLIF(address_city, '')\n    END`;
};

const hasUsableInfoSql = String.raw`(
  NULLIF(trim(coalesce(address_city, '')), '') IS NOT NULL
  OR NULLIF(regexp_replace(CAST(address_zipOrPostcode AS STRING), '[^0-9]', ''), '') IS NOT NULL
  OR NULLIF(trim(coalesce(CAST(specialties AS STRING), '')), '') IS NOT NULL
  OR NULLIF(trim(coalesce(CAST(equipment AS STRING), '')), '') IS NOT NULL
  OR try_cast(capacity AS INT) IS NOT NULL
  OR try_cast(numberDoctors AS INT) IS NOT NULL
  OR NULLIF(trim(coalesce(description, '')), '') IS NOT NULL
  OR NULLIF(trim(coalesce(officialWebsite, '')), '') IS NOT NULL
  OR source_urls IS NOT NULL
  OR coalesce(try_cast(distinct_social_media_presence_count AS INT), 0) > 0
  OR coalesce(try_cast(post_metrics_post_count AS INT), 0) > 0
  OR coalesce(try_cast(engagement_metrics_n_followers AS INT), 0) > 0
  OR coalesce(try_cast(number_of_facts_about_the_organization AS INT), 0) > 0
)`;

const fullSql = String.raw`
WITH facility_base_raw AS (
  SELECT
    unique_id,
    name AS facility_name,
    ${buildCityCaseStatement()} AS city,
    coalesce(
      NULLIF(regexp_extract(regexp_replace(CAST(address_zipOrPostcode AS STRING), '[^0-9]', ''), '(\\d{6})', 1), ''),
      NULLIF(regexp_extract(coalesce(description, ''), '(?<!\\d)(\\d{6})(?!\\d)', 1), ''),
      NULLIF(
        regexp_extract(
          concat_ws(
            ' ',
            coalesce(CAST(source_urls AS STRING), ''),
            coalesce(CAST(officialWebsite AS STRING), '')
          ),
          '(?<!\\d)(\\d{6})(?!\\d)',
          1
        ),
        ''
      ),
      NULLIF(regexp_extract(coalesce(name, ''), '(?<!\\d)(\\d{6})(?!\\d)', 1), '')
    ) AS pincode,
    lower(concat_ws(
      ' ',
      coalesce(name, ''),
      coalesce(description, ''),
      coalesce(CAST(capability AS STRING), ''),
      coalesce(CAST(specialties AS STRING), ''),
      coalesce(CAST(procedure AS STRING), ''),
      coalesce(CAST(equipment AS STRING), '')
    )) AS text_blob,
    coalesce(description, '') AS description,
    NULLIF(officialWebsite, '') AS official_website,
    CAST(source_urls AS STRING) AS source_urls_json,
    lower(coalesce(facilityTypeId, organization_type, 'facility')) AS facility_type_id,
    lower(coalesce(operatorTypeId, 'unknown')) AS operator_type,
    try_cast(numberDoctors AS INT) AS doctor_count,
    try_cast(capacity AS INT) AS bed_capacity,
    coalesce(try_cast(distinct_social_media_presence_count AS INT), 0) AS social_presence_count,
    coalesce(try_cast(post_metrics_post_count AS INT), 0) AS recent_post_count,
    coalesce(try_cast(engagement_metrics_n_followers AS INT), 0) AS follower_count,
    coalesce(try_cast(number_of_facts_about_the_organization AS INT), 0) AS fact_count,
    CAST(latitude AS STRING) AS latitude_raw,
    CAST(longitude AS STRING) AS longitude_raw,
    address_stateOrRegion AS source_state
  FROM databricks_virtue_foundation_dataset_dais_2026.virtue_foundation_dataset.facilities
  WHERE NULLIF(trim(coalesce(name, '')), '') IS NOT NULL
    AND ${hasUsableInfoSql}
),
facility_base_deduped AS (
  SELECT *
  FROM (
    SELECT
      fbr.*,
      row_number() OVER (
        PARTITION BY
          lower(trim(coalesce(facility_name, ''))),
          lower(trim(coalesce(city, ''))),
          upper(trim(coalesce(source_state, '')))
        ORDER BY
          CASE WHEN pincode IS NOT NULL THEN 0 ELSE 1 END,
          CASE WHEN try_cast(latitude_raw AS DOUBLE) IS NOT NULL AND try_cast(longitude_raw AS DOUBLE) IS NOT NULL THEN 0 ELSE 1 END,
          CASE
            WHEN NULLIF(trim(coalesce(description, '')), '') IS NOT NULL
              OR official_website IS NOT NULL
              OR trim(coalesce(source_urls_json, '')) NOT IN ('', '[]', 'null', 'NULL')
            THEN 0 ELSE 1
          END,
          unique_id ASC
      ) AS dedup_rank
    FROM facility_base_raw fbr
  ) ranked
  WHERE dedup_rank = 1
),
facility_base AS (
  SELECT *
  FROM (
    SELECT
      fbd.*,
      row_number() OVER (
        ORDER BY
          (
            CASE WHEN pincode IS NULL THEN 1 ELSE 0 END
            + CASE WHEN try_cast(latitude_raw AS DOUBLE) IS NULL OR try_cast(longitude_raw AS DOUBLE) IS NULL THEN 1 ELSE 0 END
            + CASE
                WHEN NULLIF(trim(coalesce(description, '')), '') IS NULL
                 AND official_website IS NULL
                 AND trim(coalesce(source_urls_json, '')) IN ('', '[]', 'null', 'NULL')
                THEN 1 ELSE 0
              END
          ) DESC,
          CASE WHEN nullif(trim(coalesce(city, '')), '') IS NULL THEN 1 ELSE 0 END DESC,
          lower(coalesce(facility_name, '')) ASC,
          unique_id ASC
      ) AS quality_rank
    FROM facility_base_deduped fbd
  ) ranked
  WHERE quality_rank <= 10000
),
facility_capabilities AS (
  SELECT *,'Emergency' AS capability FROM facility_base WHERE text_blob RLIKE '(emergency|trauma|ambulance|critical care transport)'
  UNION ALL
  SELECT *,'ICU' AS capability FROM facility_base WHERE text_blob RLIKE '(^|[^a-z])(icu)([^a-z]|$)|intensive care|ventilator'
  UNION ALL
  SELECT *,'NICU' AS capability FROM facility_base WHERE text_blob RLIKE '(nicu|neonat|special care nursery)'
  UNION ALL
  SELECT *,'Maternity' AS capability FROM facility_base WHERE text_blob RLIKE '(maternity|obstetric|gynaecolog|gynecolog|labour room|labor room|delivery room|fertility)'
  UNION ALL
  SELECT *,'Oncology' AS capability FROM facility_base WHERE text_blob RLIKE '(oncolog|cancer|radiation|chemotherapy|tumou?r board)'
),
pincode_lookup AS (
  SELECT
    CAST(pincode AS STRING) AS pincode,
    district,
    statename,
    row_number() OVER (
      PARTITION BY CAST(pincode AS STRING)
      ORDER BY CASE WHEN latitude <> 'NA' AND longitude <> 'NA' THEN 0 ELSE 1 END, officetype ASC, officename ASC
    ) AS rn
  FROM databricks_virtue_foundation_dataset_dais_2026.virtue_foundation_dataset.india_post_pincode_directory
),
district_metrics AS (
  SELECT
    upper(regexp_replace(trim(district_name), '[^A-Z0-9]+', '')) AS district_key,
    upper(regexp_replace(trim(state_ut), '[^A-Z0-9]+', '')) AS state_key,
    institutional_birth_5y_pct,
    hh_member_covered_health_insurance_pct AS insurance_coverage_pct,
    women_age_30_49_years_ever_undergone_a_breast_exam_pct AS breast_exam_pct,
    women_age_30_49_years_ever_undergone_an_oral_cancer_exam_pct AS oral_cancer_exam_pct,
    births_attended_by_skilled_hp_5y_10_pct AS skilled_births_pct,
    TRY_CAST(regexp_extract(child_u5_who_are_underweight_weight_for_age_18_pct, '([0-9]+(\\.[0-9]+)?)', 1) AS DOUBLE) AS underweight_pct,
    TRY_CAST(regexp_extract(child_12_23m_fully_vaccinated_based_on_information_from_vax_pct, '([0-9]+(\\.[0-9]+)?)', 1) AS DOUBLE) AS fully_vaccinated_pct
  FROM databricks_virtue_foundation_dataset_dais_2026.virtue_foundation_dataset.nfhs_5_district_health_indicators
),
joined AS (
  SELECT
    fc.facility_name,
    CASE
      WHEN fc.pincode IS NOT NULL AND pl.district IS NOT NULL THEN pl.district
      ELSE coalesce(fc.city, pl.district, 'Unknown')
    END AS city,
    coalesce(pl.statename, fc.source_state, 'Unknown') AS state_name,
    CASE
      WHEN upper(coalesce(pl.statename, fc.source_state, '')) IN ('JAMMU AND KASHMIR', 'JAMMU & KASHMIR', 'LADAKH', 'HIMACHAL PRADESH', 'PUNJAB', 'HARYANA', 'DELHI', 'UTTARAKHAND', 'UTTAR PRADESH', 'CHANDIGARH', 'RAJASTHAN') THEN 'North'
      WHEN upper(coalesce(pl.statename, fc.source_state, '')) IN ('BIHAR', 'JHARKHAND', 'ODISHA', 'WEST BENGAL', 'SIKKIM', 'ANDAMAN & NICOBAR ISLANDS') THEN 'East'
      WHEN upper(coalesce(pl.statename, fc.source_state, '')) IN ('GOA', 'GUJARAT', 'MAHARASHTRA', 'MADHYA PRADESH', 'CHHATTISGARH', 'DADRA & NAGAR HAVELI AND DAMAN & DIU') THEN 'West'
      WHEN upper(coalesce(pl.statename, fc.source_state, '')) IN ('ANDHRA PRADESH', 'TELANGANA', 'KARNATAKA', 'KERALA', 'TAMIL NADU', 'PUDUCHERRY', 'LAKSHADWEEP') THEN 'South'
      WHEN upper(coalesce(pl.statename, fc.source_state, '')) IN ('ASSAM', 'ARUNACHAL PRADESH', 'MANIPUR', 'MEGHALAYA', 'MIZORAM', 'NAGALAND', 'TRIPURA') THEN 'Northeast'
      ELSE 'Central'
    END AS region,
    fc.facility_type_id,
    fc.operator_type,
    fc.capability,
    fc.description,
    fc.official_website,
    fc.source_urls_json,
    fc.doctor_count,
    fc.bed_capacity,
    fc.social_presence_count,
    fc.recent_post_count,
    fc.follower_count,
    fc.fact_count,
    fc.pincode,
    pl.district,
    coalesce(pl.statename, fc.source_state) AS mapped_state,
    dm.institutional_birth_5y_pct,
    dm.insurance_coverage_pct,
    dm.breast_exam_pct,
    dm.oral_cancer_exam_pct,
    dm.skilled_births_pct,
    dm.underweight_pct,
    dm.fully_vaccinated_pct
  FROM facility_capabilities fc
  LEFT JOIN pincode_lookup pl ON fc.pincode = pl.pincode AND pl.rn = 1
  LEFT JOIN district_metrics dm
    ON upper(regexp_replace(trim(pl.district), '[^A-Z0-9]+', '')) = dm.district_key
   AND upper(regexp_replace(trim(pl.statename), '[^A-Z0-9]+', '')) = dm.state_key
),
scored AS (
  SELECT *,
    greatest(18, least(98,
      28
      + CASE WHEN official_website IS NOT NULL THEN 8 ELSE 0 END
      + CASE WHEN social_presence_count >= 3 THEN 8 WHEN social_presence_count >= 1 THEN 4 ELSE 0 END
      + CASE WHEN recent_post_count >= 5 THEN 6 WHEN recent_post_count >= 1 THEN 3 ELSE 0 END
      + CASE WHEN coalesce(doctor_count, 0) >= 80 THEN 12 WHEN coalesce(doctor_count, 0) >= 30 THEN 8 WHEN coalesce(doctor_count, 0) >= 10 THEN 4 ELSE 0 END
      + CASE WHEN coalesce(bed_capacity, 0) >= 150 THEN 12 WHEN coalesce(bed_capacity, 0) >= 75 THEN 8 WHEN coalesce(bed_capacity, 0) >= 20 THEN 4 ELSE 0 END
      + CASE WHEN fact_count >= 15 THEN 6 WHEN fact_count >= 5 THEN 3 ELSE 0 END
      + CASE capability
          WHEN 'Emergency' THEN CASE WHEN coalesce(skilled_births_pct, 0) >= 90 THEN 7 WHEN coalesce(skilled_births_pct, 0) >= 75 THEN 4 WHEN coalesce(skilled_births_pct, 0) > 0 THEN 2 ELSE 0 END
          WHEN 'ICU' THEN CASE WHEN coalesce(insurance_coverage_pct, 0) >= 60 THEN 6 WHEN coalesce(insurance_coverage_pct, 0) >= 30 THEN 3 WHEN coalesce(insurance_coverage_pct, 0) > 0 THEN 1 ELSE 0 END
          WHEN 'NICU' THEN CASE WHEN coalesce(fully_vaccinated_pct, 0) >= 90 THEN 7 WHEN coalesce(fully_vaccinated_pct, 0) >= 70 THEN 4 WHEN coalesce(fully_vaccinated_pct, 0) > 0 THEN 2 ELSE 0 END
          WHEN 'Maternity' THEN CASE WHEN coalesce(institutional_birth_5y_pct, 0) >= 95 THEN 8 WHEN coalesce(institutional_birth_5y_pct, 0) >= 85 THEN 5 WHEN coalesce(institutional_birth_5y_pct, 0) > 0 THEN 2 ELSE 0 END
          WHEN 'Oncology' THEN CASE WHEN coalesce(breast_exam_pct, 0) >= 10 THEN 7 WHEN coalesce(breast_exam_pct, 0) >= 5 THEN 4 WHEN coalesce(breast_exam_pct, 0) > 0 THEN 2 ELSE 0 END
          ELSE 0 END
      + CASE WHEN district IS NOT NULL THEN 5 ELSE -4 END
    )) AS trust_score
  FROM joined
),
ranked AS (
  SELECT *, row_number() OVER (PARTITION BY capability ORDER BY trust_score DESC, social_presence_count DESC, coalesce(doctor_count, 0) DESC, facility_name ASC) AS capability_rank
  FROM scored
)
SELECT capability, COUNT(*) AS cnt
FROM ranked
GROUP BY capability
ORDER BY capability
`;

const countSql = `SELECT SUM(cnt) FROM (${fullSql}) x`;

function downloadText(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, { headers, rejectUnauthorized: false }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
    request.on('error', reject);
  });
}

async function run(statement) {
  const client = new WorkspaceClient({});
  const response = await client.statementExecution.executeStatement({
    warehouse_id: warehouseId,
    statement,
    wait_timeout: '50s',
    disposition: 'EXTERNAL_LINKS',
    format: 'JSON_ARRAY',
  });

  const meta = {
    state: response.status?.state,
    totalRowCount: response.manifest?.total_row_count,
    totalChunkCount: response.manifest?.total_chunk_count,
    nextChunkIndex: response.result?.next_chunk_index ?? null,
    firstChunkExternalLinks: response.result?.external_links?.length ?? 0,
  };

  let rows = [];
  let chunk = response.result;
  let links = 0;
  while (chunk) {
    if (chunk.external_links?.length) {
      for (const link of chunk.external_links) {
        links += 1;
        const chunkText = await downloadText(link.external_link, link.http_headers ?? {});
        rows.push(...JSON.parse(chunkText));
      }
    } else if (Array.isArray(chunk.data_array)) {
      rows.push(...chunk.data_array);
    }
    if (chunk.next_chunk_index === undefined || chunk.next_chunk_index === null) break;
    chunk = await client.statementExecution.getStatementResultChunkN({
      statement_id: response.statement_id,
      chunk_index: chunk.next_chunk_index,
    });
  }

  return { meta, rows, links };
}

const countRes = await run(countSql);
console.log('COUNT_META', JSON.stringify(countRes.meta));
console.log('COUNT_ROWS', JSON.stringify(countRes.rows));

const fullRes = await run(fullSql);
console.log('FULL_META', JSON.stringify(fullRes.meta));
console.log('FULL_FETCHED_ROWS', fullRes.rows.length);
console.log('FULL_FETCHED_LINKS', fullRes.links);
for (const row of fullRes.rows) {
  console.log('FULL_ROW', JSON.stringify(row));
}
