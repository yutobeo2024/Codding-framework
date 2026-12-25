// Tìm lời gọi hàm trong một lệnh SQL. Hàm do dự án tự viết có thể xóa hay sửa bất cứ bảng nào, dù lệnh chỉ ghi vào bảng vừa tạo.
// Chỉ tin danh sách hàm có sẵn của Postgres không đổi dữ liệu; hàm lạ thì bên gọi phải nói ra.

/** Từ đứng trước "(" mà không phải gọi hàm, gồm cả tên kiểu như varchar(20). */
const KEYWORDS = new Set(`values in and or not exists any all some select from where when then else case on using over filter as with by returning set
  distinct union except intersect group having limit offset fetch conflict is like ilike between row lateral join materialized array rollup cube sets within
  to varchar char bpchar character varying numeric decimal timestamp timestamptz time timetz bit float interval`.split(/\s+/));
const SAFE = new Set(`now clock_timestamp statement_timestamp transaction_timestamp current_timestamp current_time localtimestamp localtime
  timezone age date date_trunc date_part date_bin extract make_date make_time make_interval make_timestamp make_timestamptz isfinite justify_days justify_hours justify_interval
  to_char to_date to_timestamp to_number to_hex chr ascii starts_with string_to_table quote_nullable to_tsvector to_regclass pg_typeof current_setting
  gen_random_uuid uuid_generate_v1 uuid_generate_v4 uuidv4 uuidv7 random gen_random_bytes gen_salt crypt hmac md5 sha224 sha256 sha384 sha512 digest encode decode hashtext hashtextextended
  nextval currval lastval pg_get_serial_sequence exp ln log width_bucket stddev stddev_pop stddev_samp variance var_pop var_samp corr covar_pop covar_samp mode
  to_tsquery plainto_tsquery phraseto_tsquery websearch_to_tsquery setweight ts_rank ts_rank_cd pg_size_pretty percentile_cont percentile_disc bit_and bit_or any_value cume_dist grouping num_nulls num_nonnulls
  array_prepend array_cat array_replace array_positions array_ndims array_upper array_lower
  json_typeof json_each json_each_text json_object_keys jsonb_object_keys json_array_length jsonb_pretty jsonb_insert jsonb_extract_path jsonb_extract_path_text jsonb_path_query jsonb_path_exists
  json_to_record jsonb_to_record json_to_recordset jsonb_to_recordset jsonb_populate_recordset json_populate_recordset json_object jsonb_object
  coalesce nullif greatest least cast lower upper initcap trim btrim ltrim rtrim length char_length octet_length substring substr position strpos overlay replace
  regexp_count regexp_instr regexp_like regexp_substr array_to_json jsonb_path_query_array jsonb_path_query_first
  regexp_replace regexp_match regexp_matches regexp_split_to_array regexp_split_to_table split_part string_to_array array_to_string translate concat concat_ws
  left right lpad rpad repeat reverse format quote_literal quote_ident unaccent
  abs round floor ceil ceiling trunc mod power sqrt sign div count sum min max avg bool_and bool_or every array_agg string_agg json_agg jsonb_agg json_object_agg jsonb_object_agg
  row_number rank dense_rank percent_rank ntile lag lead first_value last_value nth_value generate_series unnest array_length cardinality array_append array_remove array_position
  to_json to_jsonb row_to_json json_build_object jsonb_build_object json_build_array jsonb_build_array jsonb_set jsonb_array_elements jsonb_array_elements_text jsonb_each jsonb_each_text
  jsonb_array_length jsonb_typeof jsonb_strip_nulls json_array_elements json_array_elements_text`.split(/\s+/));

const is = (t, kind, value) => t?.kind === kind && t.value === value;

/** Từ đứng ngay trước ngoặc mở ứng với ngoặc đóng ở vị trí close. */
function wordBeforeGroup(tokens, close) {
  let depth = 0;
  for (let i = close; i >= 0; i--) {
    if (is(tokens[i], 'other', ')')) depth++;
    if (is(tokens[i], 'other', '(') && !--depth) return tokens[i - 1];
  }
  return undefined;
}

/** Tên hàm đầu tiên máy không biết trong danh sách từ, hoặc null. Tên có schema khác pg_catalog thì luôn là không biết. */
export function unknownCall(tokens) {
  for (let i = 0; i < tokens.length - 1; i++) {
    const t = tokens[i];
    if (!['word', 'name'].includes(t.kind) || !is(tokens[i + 1], 'other', '(')) continue;
    const before = tokens[i - 1];
    if (is(before, 'other', '.')) {
      const schema = tokens[i - 2]?.value;
      // extensions, auth: hai schema Supabase dựng sẵn, dự án không ghi hàm của mình vào đó.
      const known = ['pg_catalog', 'extensions'].includes(schema) ? SAFE.has(t.value) : schema === 'auth' && ['uid', 'role', 'jwt', 'email'].includes(t.value);
      if (!known) return `${schema}.${t.value}`;
      continue;
    }
    // "x::vector(3)" là ép kiểu.
    if (is(before, 'other', ':') && is(tokens[i - 2], 'other', ':')) continue;
    // "as t (a, b)" và "with t (a) as" là đặt tên cột.
    if (['as', 'with', 'recursive', 'ordinality'].some((w) => is(before, 'word', w))) continue;
    if (t.kind === 'word' ? KEYWORDS.has(t.value) || SAFE.has(t.value) : SAFE.has(t.value)) continue;
    // "loans l (id)" hay "f(1) g (n)": tên bí danh đứng ngay sau một tên hay dấu đóng ngoặc.
    // Trừ "distinct on (…) f(": sau ngoặc đó là một biểu thức.
    if (is(before, 'other', ')') && !is(wordBeforeGroup(tokens, i - 1), 'word', 'on')) continue;
    return t.value;
  }
  return null;
}
