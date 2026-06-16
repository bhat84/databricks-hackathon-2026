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

const sql = String.raw`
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
          concat_ws(' ', coalesce(CAST(source_urls AS STRING), ''), coalesce(CAST(officialWebsite AS STRING), '')),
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
        PARTITION BY lower(trim(coalesce(facility_name, ''))), lower(trim(coalesce(city, ''))), upper(trim(coalesce(source_state, '')))
        ORDER BY
          CASE WHEN pincode IS NOT NULL THEN 0 ELSE 1 END,
          CASE WHEN try_cast(latitude_raw AS DOUBLE) IS NOT NULL AND try_cast(longitude_raw AS DOUBLE) IS NOT NULL THEN 0 ELSE 1 END,
          CASE WHEN NULLIF(trim(coalesce(description, '')), '') IS NOT NULL OR official_website IS NOT NULL OR trim(coalesce(source_urls_json, '')) NOT IN ('', '[]', 'null', 'NULL') THEN 0 ELSE 1 END,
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
            + CASE WHEN NULLIF(trim(coalesce(description, '')), '') IS NULL AND official_website IS NULL AND trim(coalesce(source_urls_json, '')) IN ('', '[]', 'null', 'NULL') THEN 1 ELSE 0 END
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
)
SELECT capability, COUNT(*) AS cnt
FROM facility_capabilities
GROUP BY capability
ORDER BY capability
`;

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

const client = new WorkspaceClient({});
const response = await client.statementExecution.executeStatement({
  warehouse_id: warehouseId,
  statement: sql,
  wait_timeout: '50s',
  disposition: 'EXTERNAL_LINKS',
  format: 'JSON_ARRAY',
});

console.log('STATE', response.status?.state);
console.log('MANIFEST_TOTAL_ROW_COUNT', response.manifest?.total_row_count);
console.log('MANIFEST_TOTAL_CHUNK_COUNT', response.manifest?.total_chunk_count);
console.log('HAS_NEXT_CHUNK_INDEX', response.result?.next_chunk_index ?? null);
console.log('FIRST_CHUNK_EXTERNAL_LINKS', response.result?.external_links?.length ?? 0);

let rows = [];
let chunk = response.result;
let chunkCounter = 0;
let linkCounter = 0;

while (chunk) {
  chunkCounter += 1;
  if (chunk.external_links?.length) {
    for (const link of chunk.external_links) {
      linkCounter += 1;
      const chunkText = await downloadText(link.external_link, link.http_headers ?? {});
      const chunkRows = JSON.parse(chunkText);
      rows.push(...chunkRows);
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

console.log('FETCHED_CHUNKS', chunkCounter);
console.log('FETCHED_EXTERNAL_LINKS', linkCounter);
console.log('FETCHED_ROWS', rows.length);
for (const row of rows) {
  console.log('ROW', JSON.stringify(row));
}
