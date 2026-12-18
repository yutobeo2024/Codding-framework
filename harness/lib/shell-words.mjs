// Tách một dòng lệnh Bash hoặc PowerShell thành từng lệnh, từng từ, đúng dấu nháy, để hook biết
// "git push" là lệnh thật hay chỉ là chữ nằm trong thông điệp. Không thực thi, không bung biến.

/** Phần chỉ biết lúc chạy (biến, lệnh lồng) được thay bằng một trong ba dấu này. */
export const UNKNOWN = '\u0000';
export const CURRENT_BRANCH = '\u0001';
export const REPO_TOP = '\u0002';
/** Hai phần tử đặc biệt trong danh sách lệnh: vào và ra một shell con. */
export const ENTER = '(';
export const LEAVE = ')';

const BRANCH_COMMAND = /^git\s+(?:branch\s+--show-current|rev-parse\s+--abbrev-ref\s+(?:HEAD|@)|symbolic-ref\s+(?:(?:--short|-q|--quiet)\s+)+HEAD)$/;
const TOP_COMMAND = /^git\s+rev-parse\s+--show-toplevel$/;
const REDIRECT = /^(?:<<<|>>|>&|>\||<>|<&|>|<)/;

function valueOf(source) {
  const text = source.trim();
  if (BRANCH_COMMAND.test(text)) return CURRENT_BRANCH;
  return TOP_COMMAND.test(text) ? REPO_TOP : UNKNOWN;
}

class Splitter {
  constructor(text, powershell) {
    this.s = text.replace(/\r\n/g, '\n');
    this.ps = powershell;
    this.i = 0;
    this.out = [];
  }

  at(text) { return this.s.startsWith(text, this.i); }

  /** Đọc lệnh lồng tới dấu đóng, đẩy các lệnh trong đó ra trước, trả giá trị thay thế. */
  nested(skip, close) {
    this.i += skip;
    const start = this.i;
    this.out.push(ENTER);
    this.run(close);
    this.out.push(LEAVE);
    return valueOf(this.s.slice(start, this.i - 1));
  }

  /** Con trỏ đang ở "$". */
  dollar() {
    if (this.at('$(')) return this.nested(2, ')');
    if (this.at('${')) {
      const end = this.s.indexOf('}', this.i);
      this.i = end < 0 ? this.s.length : end + 1;
      return UNKNOWN;
    }
    // "$sha:main" ở Bash là biến rồi tới ":main"; ở PowerShell cả cụm là một tên biến.
    const pattern = this.ps ? /^\$(?:(?:\w+:)?\w+(?:\.\w+)*|[?$^])/ : /^\$(?:\w+|[?!#@*$-])/;
    const name = pattern.exec(this.s.slice(this.i, this.i + 200));
    this.i += name ? name[0].length : 1;
    return name ? UNKNOWN : '$';
  }

  single() {
    let text = '';
    for (this.i++; this.i < this.s.length; this.i++) {
      if (this.s[this.i] !== "'") text += this.s[this.i];
      else if (this.ps && this.s[this.i + 1] === "'") { text += "'"; this.i++; } else break;
    }
    this.i++;
    return text;
  }

  double() {
    const escape = this.ps ? '`' : '\\';
    let text = '';
    this.i++;
    while (this.i < this.s.length) {
      const c = this.s[this.i];
      if (c === escape) {
        const next = this.s[this.i + 1] ?? '';
        if (next !== '\n') text += this.ps || '"\\$`'.includes(next) ? next : c + next;
        this.i += 2;
      } else if (c === '"') {
        if (!(this.ps && this.s[this.i + 1] === '"')) break;
        text += '"';
        this.i += 2;
      } else if (c === '$') text += this.dollar();
      else if (c === '`') text += this.nested(1, '`');
      else { text += c; this.i++; }
    }
    this.i++;
    return text;
  }

  /** Chuỗi nhiều dòng của PowerShell: @' … '@ và @" … "@, dấu đóng phải ở đầu dòng. */
  hereString() {
    const end = this.s.indexOf(`\n${this.s[this.i + 1]}@`, this.i);
    const text = this.s.slice(this.i + 2, end < 0 ? this.s.length : end);
    this.i = end < 0 ? this.s.length : end + 3;
    return text;
  }

  skipHeredocs(list) {
    for (const { tag, dash } of list.splice(0)) {
      while (this.i < this.s.length) {
        const eol = this.s.indexOf('\n', this.i);
        const line = this.s.slice(this.i, eol < 0 ? this.s.length : eol);
        this.i = eol < 0 ? this.s.length : eol + 1;
        if ((dash ? line.replace(/^\t+/, '') : line) === tag) break;
      }
    }
  }

  run(close) {
    const { s, ps } = this;
    const heredocs = [];
    let words = [];
    let word = null;
    let dropNext = false; // từ kế là đích của dấu chuyển hướng, không phải tham số
    const add = (text) => { word = (word ?? '') + text; };
    const endWord = () => {
      if (word === null) return;
      if (dropNext) dropNext = false; else words.push(word);
      word = null;
    };
    const endCommand = () => {
      endWord();
      dropNext = false;
      if (words.length) this.out.push(words);
      words = [];
    };

    while (this.i < s.length) {
      const c = s[this.i];
      if (close && c === close) { this.i++; break; }
      const heredoc = !ps && c === '<' && /^<<(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([\w.-]+))/.exec(s.slice(this.i, this.i + 200));
      if (c === (ps ? '`' : '\\')) {
        if (s[this.i + 1] !== '\n') add(s[this.i + 1] ?? '');
        this.i += 2;
      } else if (ps && word === null && /^@['"]\s*\n/.test(s.slice(this.i, this.i + 80))) add(this.hereString());
      else if (!ps && (this.at("$'") || this.at('$"'))) this.i++;
      else if (c === "'") add(this.single());
      else if (c === '"') add(this.double());
      else if (c === '$') add(this.dollar());
      else if (c === '`') add(this.nested(1, '`'));
      else if (ps && word === null && this.at('<#')) {
        const end = s.indexOf('#>', this.i);
        this.i = end < 0 ? s.length : end + 2;
      } else if (c === '#' && word === null) {
        while (this.i < s.length && s[this.i] !== '\n') this.i++;
      } else if (heredoc) {
        endWord();
        heredocs.push({ dash: heredoc[1] === '-', tag: heredoc[2] ?? heredoc[3] ?? heredoc[4] });
        this.i += heredoc[0].length;
      } else if (c === '>' || c === '<' || this.at('&>')) {
        if (word !== null && /^(?:\d+|\*)$/.test(word)) word = null;
        endWord();
        if (c === '&') this.i++;
        this.i += REDIRECT.exec(s.slice(this.i, this.i + 3))[0].length;
        if (s[this.i] === '(') add(this.nested(1, ')'));
        dropNext = true;
      } else if (c === '(') {
        if (word !== null || (ps && words.length)) add(this.nested(1, ')'));
        else { endCommand(); this.nested(1, ')'); }
      } else if (c === '\n' || c === ';' || c === '&' || c === '|' || c === ')' || (ps && word === null && (c === '{' || c === '}'))
        || (ps && c === '}' && !word.includes('{'))) {
        endCommand();
        this.i++;
        if (c === '\n') this.skipHeredocs(heredocs);
      } else if (/\s/.test(c)) { endWord(); this.i++; } else { add(c); this.i++; }
    }
    endCommand();
  }
}

const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', '}', 'command', 'builtin', 'nohup', 'exec', 'time', 'sudo', 'env', 'nice', 'timeout', 'stdbuf']);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash']);
const POWERSHELLS = new Set(['powershell', 'pwsh']);

/** Bọc lại một từ bằng nháy đơn của Bash để tách lần nữa ra đúng từ đó. */
const quoteWord = (word) => `'${word.replaceAll("'", "'\\''")}'`;

export const programName = (word) => word.split(/[\\/]/).pop().toLowerCase().replace(/\.(?:exe|cmd)$/, '');

/** xargs thêm tham số đọc từ đầu vào: thay vào chỗ {} (khi có -I), không thì nối vào cuối, số lượng không biết trước. */
function xargsCommand(words) {
  let i = 1;
  let mark = null;
  for (; i < words.length && words[i].startsWith('-'); i++) {
    const replace = /^(?:-I(.*)|-i(.*)|--replace(?:=(.*))?)$/s.exec(words[i]);
    if (replace) mark = words[i] === '-I' ? words[++i] : replace[1] || replace[2] || replace[3] || '{}';
    else if (/^(?:-[adELnPs]|--(?:arg-file|delimiter|max-args|max-chars|max-lines|max-procs))$/.test(words[i])) i++;
  }
  const command = words.slice(i);
  return mark ? command.map((w) => w.replaceAll(mark, UNKNOWN)) : [...command, UNKNOWN, UNKNOWN];
}

/** Bỏ phần đứng trước chương trình thật: từ khóa, gán biến, sudo, timeout 30… */
function stripPrefix(words) {
  let i = 0;
  for (;;) {
    if (i >= words.length) return [];
    if (/^\w+=/.test(words[i])) i++;
    else if (words[i] === 'xargs') return stripPrefix(xargsCommand(words.slice(i)));
    else if (words[i + 1] === '=') i += 2; // PowerShell: $x = git …
    else if (KEYWORDS.has(words[i])) {
      i++;
      while (i < words.length && /^(?:-.*|\d+(?:\.\d+)?[smhd]?)$/.test(words[i])) i++;
    } else return words.slice(i);
  }
}

// Tham số có giá trị đi kèm của powershell.exe, để tìm phần lệnh đứng sau khi không viết -Command.
const PS_WITH_VALUE = /^-(?:ex(?:ecutionpolicy)?|ep|w(?:indowstyle)?|v(?:ersion)?|psconsolefile|inputformat|if|outputformat|of|configurationname|workingdirectory|wd)$/i;
const ENCODED = /^-e(?:c|nc|ncodedcommand|ncodedcomman|ncodedcomma|ncoded)?$/i;
const START_PROCESS = new Set(['start-process', 'saps', 'start']);

/** Start-Process git -ArgumentList 'push','origin','main': chương trình và tham số, viết lại thành một lệnh. */
function startProcess(words) {
  const positional = [];
  let file = null;
  let list = null;
  for (let i = 1; i < words.length; i++) {
    const w = words[i];
    if (/^-(?:f(?:ilepath)?|path)$/i.test(w)) file = words[++i];
    else if (/^-(?:a(?:rgumentlist)?|args)$/i.test(w)) list = words[++i];
    else if (/^-(?:workingdirectory|verb|redirectstandard\w*|windowstyle|credential)$/i.test(w)) i++;
    else if (!w.startsWith('-')) positional.push(w);
  }
  file ??= positional.shift();
  list ??= positional.shift();
  if (!file) return null;
  return [file, ...(list ?? '').split(/[\s,]+/).filter(Boolean)];
}

/** Lệnh PowerShell mã hóa base64 (UTF-16LE) sau -EncodedCommand. */
const decode = (text) => Buffer.from(text, 'base64').toString('utf16le');

/**
 * Câu lệnh nằm trong tham số của một shell khác, ví dụ bash -c "…", iex '…'. Trả { text, powershell },
 * hoặc { words } khi đã ra thẳng một lệnh (Start-Process). Không phải thì trả null.
 */
function innerScript(words) {
  const name = programName(words[0]);
  if (name === 'eval') return { text: words.slice(1).join(' '), powershell: false };
  if (name === 'invoke-expression' || name === 'iex') {
    return { text: words.slice(1).filter((w) => !/^-c(?:ommand)?$/i.test(w)).join(' '), powershell: true };
  }
  if (START_PROCESS.has(name)) {
    const command = startProcess(words);
    return command && { words: command };
  }
  if (POWERSHELLS.has(name)) {
    const encoded = words.findIndex((w, i) => i > 0 && ENCODED.test(w));
    if (encoded > 0 && words[encoded + 1]) return { text: decode(words[encoded + 1]), powershell: true };
  }
  const flag = words.findIndex((w, i) => i > 0 && (
    SHELLS.has(name) ? /^-\w*c$/.test(w) : POWERSHELLS.has(name) ? /^-c(?:ommand)?$/i.test(w) : name === 'cmd' && /^\/[ck]$/i.test(w)));
  if (flag < 0 && name === 'powershell' && !words.some((w) => /^-f(?:ile)?$/i.test(w))) {
    // powershell.exe coi phần còn lại sau các cờ là lệnh, không cần -Command.
    let i = 1;
    while (i < words.length && words[i].startsWith('-')) i += PS_WITH_VALUE.test(words[i]) ? 2 : 1;
    return i < words.length ? { text: words.slice(i).join(' '), powershell: true } : null;
  }
  if (flag < 0 || words[flag + 1] === undefined) return null;
  const text = SHELLS.has(name) ? words[flag + 1] : words.slice(flag + 1).join(' ');
  return { text, powershell: POWERSHELLS.has(name) };
}

/** Trả mảng: mỗi phần tử là mảng từ của một lệnh, hoặc ENTER, LEAVE. Theo đúng thứ tự chạy. */
export function splitCommands(text, { powershell = false } = {}, depth = 0) {
  const splitter = new Splitter(text, powershell);
  splitter.run(null);
  return splitter.out.flatMap((item) => {
    if (!Array.isArray(item)) return [item];
    const words = stripPrefix(item);
    if (!words.length) return [];
    const inner = depth < 5 ? innerScript(words) : null;
    if (inner?.words) return [ENTER, ...splitCommands(inner.words.map(quoteWord).join(' '), {}, depth + 1), LEAVE];
    return inner ? [ENTER, ...splitCommands(inner.text, inner, depth + 1), LEAVE] : [words];
  });
}
