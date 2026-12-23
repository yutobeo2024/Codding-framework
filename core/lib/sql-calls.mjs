// Tìm lời gọi hàm trong một lệnh SQL. Hàm do dự án tự viết có thể xóa hay sửa bất cứ bảng nào, dù lệnh chỉ ghi vào bảng vừa tạo.
// Chỉ tin danh sách hàm có sẵn của Postgres không đổi dữ liệu; hàm lạ thì bên gọi phải nói ra.

/** Từ đứng trước "(" mà không phải gọi hàm, gồm cả tên kiểu như varchar(20). */
const KEYWORDS = new Set(`values in and or not exists any all some select from where when then else case on using over filter as with by returning set
  distinct union except intersect group having limit offset fetch conflict is like ilike between row lateral join materialized array rollup cube sets within
  varchar char character varying numeric decimal timestamp timestamptz time timetz bit float interval`.split(/\s+/));
const SAFE = new Set(`now clock_timestamp statement_timestamp transaction_timestamp timezone age date_trunc date_part extract make_date make_interval make_timestamp
  to_char to_date to_timestamp to_number gen_random_uuid uuid_generate_v4 random md5 sha256 digest encode decode nextval currval
  coalesce nullif greatest least cast lower upper initcap trim btrim ltrim rtrim length char_length octet_length substring substr position strpos overlay replace
  regexp_replace regexp_match regexp_matches regexp_split_to_array regexp_split_to_table split_part string_to_array array_to_string translate concat concat_ws
  left right lpad rpad repeat reverse format quote_literal quote_ident unaccent
  abs round floor ceil ceiling trunc mod power sqrt sign div count sum min max avg bool_and bool_or every array_agg string_agg json_agg jsonb_agg json_object_agg jsonb_object_agg
  row_number rank dense_rank percent_rank ntile lag lead first_value last_value nth_value generate_series unnest array_length cardinality array_append array_remove array_position
  to_json to_jsonb row_to_json json_build_object jsonb_build_object json_build_array jsonb_build_array jsonb_set jsonb_array_elements jsonb_array_elements_text jsonb_each jsonb_each_text
  jsonb_array_length jsonb_typeof jsonb_strip_nulls json_array_elements json_array_elements_text`.split(/\s+/));

const is = (t, kind, value) => t?.kind === kind && t.value === value;

/** Tên hàm đầu tiên máy không biết trong danh sách từ, hoặc null. Tên có schema khác pg_catalog thì luôn là không biết. */
export function unknownCall(tokens) {
  for (let i = 0; i < tokens.length - 1; i++) {
    const t = tokens[i];
    if (!['word', 'name'].includes(t.kind) || !is(tokens[i + 1], 'other', '(')) continue;
    const before = tokens[i - 1];
    if (is(before, 'other', '.')) {
      const schema = tokens[i - 2]?.value;
      if (schema !== 'pg_catalog' || !SAFE.has(t.value)) return `${schema}.${t.value}`;
      continue;
    }
    // "as t (a, b)" và "with t (a) as" là đặt tên cột.
    if (['as', 'with', 'recursive'].some((w) => is(before, 'word', w))) continue;
    if (t.kind === 'word' ? KEYWORDS.has(t.value) || SAFE.has(t.value) : SAFE.has(t.value)) continue;
    // "loans l (id)" hay "f(1) g (n)": tên bí danh đứng ngay sau một tên hay dấu đóng ngoặc.
    if (is(before, 'other', ')')) continue;
    return t.value;
  }
  return null;
}
