import type { TabLanguage } from '@codeshare/shared'

/**
 * Suggestions for languages that have no language service in the browser: keywords, common
 * built-ins and snippets. Both editors use them (Monaco on desktop, CodeMirror on touch devices);
 * words already in the document are added at suggestion time (see documentWords.ts).
 *
 * Snippet bodies use the syntax both editors share: `${1:default}` fields, `${0}` for the final
 * cursor, `\t` for one indent level. A literal `$` is written `\$` (Monaco would read `$name` as a
 * variable); avoid `#{` (CodeMirror reads it as a field).
 */
export interface SnippetDef {
  /** What the user types to find it. */
  label: string
  /** Shown next to the label. */
  detail: string
  body: string
}

export interface LanguageCompletions {
  keywords: readonly string[]
  builtins?: readonly string[]
  snippets: readonly SnippetDef[]
  /** An identifier in this language, for collecting words from the document. */
  wordPattern?: RegExp
}

const words = (list: string): string[] => list.split(/\s+/).filter(Boolean)

const cIf: SnippetDef = {
  label: 'if',
  detail: 'if statement',
  body: 'if (${1:condition}) {\n\t${0}\n}',
}
const cIfElse: SnippetDef = {
  label: 'ifelse',
  detail: 'if / else',
  body: 'if (${1:condition}) {\n\t${2}\n} else {\n\t${0}\n}',
}
const cWhile: SnippetDef = {
  label: 'while',
  detail: 'while loop',
  body: 'while (${1:condition}) {\n\t${0}\n}',
}
const cFor = (decl: string): SnippetDef => ({
  label: 'for',
  detail: 'for loop',
  body: `for (${decl} \${1:i} = 0; \${1:i} < \${2:n}; \${1:i}++) {\n\t\${0}\n}`,
})
const cSwitch: SnippetDef = {
  label: 'switch',
  detail: 'switch statement',
  body: 'switch (${1:value}) {\n\tcase ${2:value}:\n\t\t${0}\n\t\tbreak;\n\tdefault:\n\t\tbreak;\n}',
}
const cTry = (catchClause: string): SnippetDef => ({
  label: 'try',
  detail: 'try / catch',
  body: `try {\n\t\${1}\n} catch (${catchClause}) {\n\t\${0}\n}`,
})

const C_KEYWORDS = words(`auto break case char const continue default do double else enum extern
  float for goto if inline int long register restrict return short signed sizeof static struct
  switch typedef union unsigned void volatile while bool true false NULL`)

const C_SNIPPETS: SnippetDef[] = [
  {
    label: 'main',
    detail: 'main function',
    body: 'int main(${1:void}) {\n\t${0}\n\treturn 0;\n}',
  },
  { label: 'include', detail: '#include <…>', body: '#include <${1:stdio.h}>' },
  { label: 'printf', detail: 'printf(…)', body: 'printf("${1:%d}\\n", ${0});' },
  cFor('int'),
  cIf,
  cIfElse,
  cWhile,
  { label: 'do', detail: 'do / while', body: 'do {\n\t${0}\n} while (${1:condition});' },
  cSwitch,
  { label: 'struct', detail: 'struct', body: 'struct ${1:name} {\n\t${0}\n};' },
  {
    label: 'typedef',
    detail: 'typedef struct',
    body: 'typedef struct {\n\t${0}\n} ${1:Name};',
  },
]

/** JavaScript and TypeScript get keywords and members from Monaco's TypeScript service. */
const JS_SNIPPETS: SnippetDef[] = [
  { label: 'log', detail: 'console.log(…)', body: 'console.log(${0})' },
  cFor('let'),
  {
    label: 'forof',
    detail: 'for…of loop',
    body: 'for (const ${1:item} of ${2:items}) {\n\t${0}\n}',
  },
  {
    label: 'forin',
    detail: 'for…in loop',
    body: 'for (const ${1:key} in ${2:object}) {\n\t${0}\n}',
  },
  cIf,
  cIfElse,
  cWhile,
  cSwitch,
  cTry('${2:error}'),
  {
    label: 'function',
    detail: 'function declaration',
    body: 'function ${1:name}(${2}) {\n\t${0}\n}',
  },
  {
    label: 'arrow',
    detail: 'arrow function',
    body: 'const ${1:name} = (${2}) => {\n\t${0}\n}',
  },
  {
    label: 'class',
    detail: 'class',
    body: 'class ${1:Name} {\n\tconstructor(${2}) {\n\t\t${0}\n\t}\n}',
  },
  { label: 'import', detail: 'import { … } from', body: "import { ${2} } from '${1:module}'" },
  {
    label: 'timeout',
    detail: 'setTimeout(…)',
    body: 'setTimeout(() => {\n\t${0}\n}, ${1:1000})',
  },
]

export const LANGUAGE_COMPLETIONS: Partial<Record<TabLanguage, LanguageCompletions>> = {
  javascript: { keywords: [], snippets: JS_SNIPPETS },
  typescript: {
    keywords: [],
    snippets: [
      ...JS_SNIPPETS,
      {
        label: 'interface',
        detail: 'interface',
        body: 'interface ${1:Name} {\n\t${0}\n}',
      },
      { label: 'type', detail: 'type alias', body: 'type ${1:Name} = ${0}' },
    ],
  },

  python: {
    keywords: words(`False None True and as assert async await break class continue def del elif
      else except finally for from global if import in is lambda nonlocal not or pass raise
      return try while with yield match case self`),
    builtins: words(`abs all any ascii bin bool breakpoint bytearray bytes callable chr
      classmethod compile complex delattr dict dir divmod enumerate eval exec filter float format
      frozenset getattr globals hasattr hash help hex id input int isinstance issubclass iter len
      list locals map max memoryview min next object oct open ord pow print property range repr
      reversed round set setattr slice sorted staticmethod str sum super tuple type vars zip
      Exception ValueError TypeError KeyError IndexError __name__ __init__`),
    snippets: [
      { label: 'def', detail: 'function', body: 'def ${1:name}(${2}):\n\t${0:pass}' },
      {
        label: 'class',
        detail: 'class',
        body: 'class ${1:Name}:\n\tdef __init__(self${2}):\n\t\t${0:pass}',
      },
      { label: 'if', detail: 'if statement', body: 'if ${1:condition}:\n\t${0:pass}' },
      {
        label: 'ifelse',
        detail: 'if / else',
        body: 'if ${1:condition}:\n\t${2:pass}\nelse:\n\t${0:pass}',
      },
      { label: 'for', detail: 'for loop', body: 'for ${1:item} in ${2:items}:\n\t${0:pass}' },
      {
        label: 'forrange',
        detail: 'for i in range(…)',
        body: 'for ${1:i} in range(${2:n}):\n\t${0:pass}',
      },
      { label: 'while', detail: 'while loop', body: 'while ${1:condition}:\n\t${0:pass}' },
      {
        label: 'try',
        detail: 'try / except',
        body: 'try:\n\t${1:pass}\nexcept ${2:Exception} as ${3:e}:\n\t${0:raise}',
      },
      {
        label: 'with',
        detail: 'with statement',
        body: 'with ${1:open(path)} as ${2:f}:\n\t${0:pass}',
      },
      {
        label: 'main',
        detail: 'if __name__ == "__main__"',
        body: 'if __name__ == "__main__":\n\t${0:main()}',
      },
      {
        label: 'listcomp',
        detail: 'list comprehension',
        body: '[${1:x} for ${1:x} in ${2:items}]',
      },
    ],
  },

  java: {
    keywords: words(`abstract assert boolean break byte case catch char class const continue
      default do double else enum extends final finally float for if implements import instanceof
      int interface long native new package private protected public return short static super
      switch synchronized this throw throws transient try void volatile while var record yield
      sealed permits true false null`),
    builtins: words(`String System Integer Long Double Boolean Character Math Object List ArrayList
      Map HashMap Set HashSet Arrays Collections Optional StringBuilder Scanner Exception
      RuntimeException Thread Iterator Override`),
    snippets: [
      {
        label: 'main',
        detail: 'public static void main',
        body: 'public static void main(String[] args) {\n\t${0}\n}',
      },
      { label: 'sout', detail: 'System.out.println(…)', body: 'System.out.println(${0});' },
      {
        label: 'class',
        detail: 'class',
        body: 'public class ${1:Name} {\n\t${0}\n}',
      },
      {
        label: 'method',
        detail: 'method',
        body: 'public ${1:void} ${2:name}(${3}) {\n\t${0}\n}',
      },
      cFor('int'),
      {
        label: 'foreach',
        detail: 'for-each loop',
        body: 'for (${1:String} ${2:item} : ${3:items}) {\n\t${0}\n}',
      },
      cIf,
      cIfElse,
      cWhile,
      cSwitch,
      cTry('${2:Exception} ${3:e}'),
    ],
  },

  c: {
    keywords: C_KEYWORDS,
    builtins: words(`printf scanf malloc calloc realloc free strlen
      strcpy strncpy strcmp strcat memcpy memset fopen fclose fprintf fgets puts putchar getchar
      exit size_t stdin stdout stderr EOF`),
    snippets: C_SNIPPETS,
  },

  cpp: {
    keywords: [
      ...C_KEYWORDS,
      ...words(`alignas alignof asm catch class concept consteval constexpr constinit const_cast
        decltype delete dynamic_cast explicit export friend mutable namespace new noexcept nullptr
        operator private protected public reinterpret_cast requires static_assert static_cast
        template this thread_local throw try typeid typename using virtual override final`),
    ],
    builtins: words(`std cout cin cerr endl string vector map unordered_map set unordered_set pair
      make_pair tuple array deque queue stack priority_queue unique_ptr shared_ptr make_unique
      make_shared sort find begin end size push_back emplace_back size_t`),
    snippets: [
      ...C_SNIPPETS.filter((s) => s.label !== 'printf' && s.label !== 'typedef'),
      { label: 'cout', detail: 'std::cout << …', body: 'std::cout << ${0} << std::endl;' },
      { label: 'using', detail: 'using namespace std', body: 'using namespace std;' },
      {
        label: 'forr',
        detail: 'range-based for',
        body: 'for (auto& ${1:item} : ${2:items}) {\n\t${0}\n}',
      },
      {
        label: 'class',
        detail: 'class',
        body: 'class ${1:Name} {\npublic:\n\t${1:Name}(${2});\n\t${0}\n};',
      },
      { label: 'vector', detail: 'std::vector', body: 'std::vector<${1:int}> ${0:v};' },
      cTry('const std::exception& ${2:e}'),
    ],
  },

  csharp: {
    keywords: words(`abstract as base bool break byte case catch char checked class const
      continue decimal default delegate do double else enum event explicit extern false finally
      fixed float for foreach goto if implicit in int interface internal is lock long namespace new
      null object operator out override params private protected public readonly ref return sbyte
      sealed short sizeof stackalloc static string struct switch this throw true try typeof uint
      ulong unchecked unsafe ushort using virtual void volatile while var async await dynamic
      record get set init yield nameof when where`),
    builtins: words(`Console WriteLine ReadLine String Math List Dictionary HashSet Task Exception
      DateTime Guid StringBuilder IEnumerable Select Where ToList Count Any`),
    snippets: [
      {
        label: 'main',
        detail: 'static void Main',
        body: 'static void Main(string[] args)\n{\n\t${0}\n}',
      },
      { label: 'cw', detail: 'Console.WriteLine(…)', body: 'Console.WriteLine(${0});' },
      { label: 'class', detail: 'class', body: 'public class ${1:Name}\n{\n\t${0}\n}' },
      {
        label: 'prop',
        detail: 'auto property',
        body: 'public ${1:int} ${2:Name} { get; set; }',
      },
      cFor('int'),
      {
        label: 'foreach',
        detail: 'foreach loop',
        body: 'foreach (var ${1:item} in ${2:items})\n{\n\t${0}\n}',
      },
      cIf,
      cIfElse,
      cWhile,
      cSwitch,
      cTry('${2:Exception} ${3:e}'),
    ],
  },

  go: {
    keywords: words(`break case chan const continue default defer else fallthrough for func go
      goto if import interface map package range return select struct switch type var true false
      nil iota`),
    builtins: words(`append cap clear close complex copy delete imag len make max min new panic
      print println real recover bool byte rune string int int8 int16 int32 int64 uint uint8
      uint16 uint32 uint64 uintptr float32 float64 error any fmt Println Printf Sprintf Errorf`),
    snippets: [
      {
        label: 'main',
        detail: 'package main',
        body: 'package main\n\nimport "fmt"\n\nfunc main() {\n\t${0}\n}',
      },
      { label: 'func', detail: 'function', body: 'func ${1:name}(${2}) {\n\t${0}\n}' },
      { label: 'pl', detail: 'fmt.Println(…)', body: 'fmt.Println(${0})' },
      {
        label: 'for',
        detail: 'for loop',
        body: 'for ${1:i} := 0; ${1:i} < ${2:n}; ${1:i}++ {\n\t${0}\n}',
      },
      {
        label: 'forr',
        detail: 'for … range',
        body: 'for ${1:_}, ${2:v} := range ${3:items} {\n\t${0}\n}',
      },
      { label: 'if', detail: 'if statement', body: 'if ${1:condition} {\n\t${0}\n}' },
      { label: 'iferr', detail: 'if err != nil', body: 'if err != nil {\n\t${0:return err}\n}' },
      { label: 'struct', detail: 'struct type', body: 'type ${1:Name} struct {\n\t${0}\n}' },
      {
        label: 'interface',
        detail: 'interface type',
        body: 'type ${1:Name} interface {\n\t${0}\n}',
      },
    ],
  },

  rust: {
    keywords: words(`as async await break const continue crate dyn else enum extern false fn for
      if impl in let loop match mod move mut pub ref return self Self static struct super trait
      true type unsafe use where while`),
    builtins: words(`println! print! eprintln! format! vec! panic! assert! assert_eq! Some None
      Ok Err Option Result String Vec Box HashMap HashSet i32 i64 u32 u64 usize isize f32 f64 bool
      char str`),
    snippets: [
      { label: 'main', detail: 'fn main', body: 'fn main() {\n\t${0}\n}' },
      { label: 'fn', detail: 'function', body: 'fn ${1:name}(${2}) {\n\t${0}\n}' },
      { label: 'pl', detail: 'println!(…)', body: 'println!("{}", ${0});' },
      {
        label: 'for',
        detail: 'for loop',
        body: 'for ${1:item} in ${2:items} {\n\t${0}\n}',
      },
      { label: 'if', detail: 'if expression', body: 'if ${1:condition} {\n\t${0}\n}' },
      {
        label: 'match',
        detail: 'match expression',
        body: 'match ${1:value} {\n\t${2:_} => ${0},\n}',
      },
      { label: 'struct', detail: 'struct', body: 'struct ${1:Name} {\n\t${0}\n}' },
      { label: 'impl', detail: 'impl block', body: 'impl ${1:Name} {\n\t${0}\n}' },
      { label: 'enum', detail: 'enum', body: 'enum ${1:Name} {\n\t${0}\n}' },
      { label: 'test', detail: '#[test] function', body: '#[test]\nfn ${1:name}() {\n\t${0}\n}' },
    ],
  },

  php: {
    keywords: words(`abstract and array as break callable case catch class clone const continue
      declare default do echo else elseif empty extends final finally fn for foreach function
      global if implements include include_once instanceof interface isset list match namespace
      new or print private protected public readonly require require_once return static switch
      throw trait try unset use var while yield true false null`),
    builtins: words(`strlen str_replace explode implode count array_map array_filter array_keys
      array_values array_merge in_array json_encode json_decode var_dump print_r sprintf substr
      strpos trim date time`),
    snippets: [
      { label: 'php', detail: '<?php', body: '<?php\n\n${0}' },
      {
        label: 'function',
        detail: 'function',
        body: 'function ${1:name}(${2}) {\n\t${0}\n}',
      },
      {
        label: 'foreach',
        detail: 'foreach loop',
        body: 'foreach (\\$${1:items} as \\$${2:item}) {\n\t${0}\n}',
      },
      {
        label: 'for',
        detail: 'for loop',
        body: 'for (\\$${1:i} = 0; \\$${1:i} < ${2:n}; \\$${1:i}++) {\n\t${0}\n}',
      },
      cIf,
      cIfElse,
      cWhile,
      { label: 'class', detail: 'class', body: 'class ${1:Name}\n{\n\t${0}\n}' },
      { label: 'echo', detail: 'echo …', body: 'echo ${0};' },
      cTry('${2:Exception} \\$${3:e}'),
    ],
    wordPattern: /\$?[A-Za-z_][A-Za-z0-9_]*/g,
  },

  ruby: {
    keywords: words(`BEGIN END alias and begin break case class def defined? do else elsif end
      ensure false for if in module next nil not or redo rescue retry return self super then true
      undef unless until when while yield require require_relative attr_accessor attr_reader
      attr_writer puts print lambda proc`),
    snippets: [
      { label: 'def', detail: 'method', body: 'def ${1:name}(${2})\n\t${0}\nend' },
      {
        label: 'class',
        detail: 'class',
        body: 'class ${1:Name}\n\tdef initialize(${2})\n\t\t${0}\n\tend\nend',
      },
      { label: 'if', detail: 'if statement', body: 'if ${1:condition}\n\t${0}\nend' },
      { label: 'unless', detail: 'unless statement', body: 'unless ${1:condition}\n\t${0}\nend' },
      {
        label: 'each',
        detail: '.each do |…|',
        body: '${1:items}.each do |${2:item}|\n\t${0}\nend',
      },
      { label: 'while', detail: 'while loop', body: 'while ${1:condition}\n\t${0}\nend' },
      {
        label: 'case',
        detail: 'case / when',
        body: 'case ${1:value}\nwhen ${2:pattern}\n\t${0}\nend',
      },
      {
        label: 'begin',
        detail: 'begin / rescue',
        body: 'begin\n\t${1}\nrescue ${2:StandardError} => ${3:e}\n\t${0}\nend',
      },
    ],
  },

  kotlin: {
    keywords: words(`as break class continue do else false for fun if in interface is null
      object package return super this throw true try typealias val var when while by catch
      constructor finally get import init set where abstract annotation companion const data enum
      final infix inline inner internal lateinit open operator out override private protected
      public sealed suspend vararg`),
    builtins: words(`println print listOf mutableListOf mapOf mutableMapOf setOf arrayOf String
      Int Long Double Boolean Unit Any List Map require check let apply also run with`),
    snippets: [
      { label: 'main', detail: 'fun main', body: 'fun main() {\n\t${0}\n}' },
      { label: 'fun', detail: 'function', body: 'fun ${1:name}(${2}) {\n\t${0}\n}' },
      { label: 'class', detail: 'class', body: 'class ${1:Name} {\n\t${0}\n}' },
      { label: 'data', detail: 'data class', body: 'data class ${1:Name}(${0})' },
      {
        label: 'for',
        detail: 'for loop',
        body: 'for (${1:item} in ${2:items}) {\n\t${0}\n}',
      },
      cIf,
      cIfElse,
      cWhile,
      {
        label: 'when',
        detail: 'when expression',
        body: 'when (${1:value}) {\n\t${2:else} -> ${0}\n}',
      },
    ],
  },

  swift: {
    keywords: words(`associatedtype class deinit enum extension fileprivate func import init inout
      internal let open operator private protocol public rethrows static struct subscript
      typealias var break case continue default defer do else fallthrough for guard if in repeat
      return switch where while as Any catch false is nil super self Self throw throws true try
      async await some`),
    builtins: words(`print String Int Double Float Bool Array Dictionary Set Optional Character
      min max abs stride`),
    snippets: [
      { label: 'func', detail: 'function', body: 'func ${1:name}(${2}) {\n\t${0}\n}' },
      { label: 'class', detail: 'class', body: 'class ${1:Name} {\n\t${0}\n}' },
      { label: 'struct', detail: 'struct', body: 'struct ${1:Name} {\n\t${0}\n}' },
      {
        label: 'for',
        detail: 'for-in loop',
        body: 'for ${1:item} in ${2:items} {\n\t${0}\n}',
      },
      { label: 'if', detail: 'if statement', body: 'if ${1:condition} {\n\t${0}\n}' },
      {
        label: 'iflet',
        detail: 'if let',
        body: 'if let ${1:value} = ${2:optional} {\n\t${0}\n}',
      },
      {
        label: 'guard',
        detail: 'guard … else',
        body: 'guard ${1:condition} else {\n\t${0:return}\n}',
      },
      {
        label: 'switch',
        detail: 'switch statement',
        body: 'switch ${1:value} {\ncase ${2:pattern}:\n\t${0}\ndefault:\n\tbreak\n}',
      },
    ],
  },

  sql: {
    keywords: words(`SELECT FROM WHERE INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE ALTER
      DROP INDEX VIEW JOIN INNER LEFT RIGHT FULL OUTER CROSS ON AS AND OR NOT NULL IS IN BETWEEN
      LIKE ORDER BY GROUP HAVING LIMIT OFFSET DISTINCT UNION ALL EXISTS CASE WHEN THEN ELSE END
      PRIMARY KEY FOREIGN REFERENCES DEFAULT UNIQUE CHECK CONSTRAINT INTEGER INT VARCHAR TEXT
      BOOLEAN DATE TIMESTAMP DECIMAL ASC DESC WITH RETURNING`),
    builtins: words(`COUNT SUM AVG MIN MAX COALESCE NULLIF CAST LOWER UPPER LENGTH SUBSTRING TRIM
      NOW ROUND`),
    snippets: [
      {
        label: 'select',
        detail: 'SELECT … FROM … WHERE',
        body: 'SELECT ${1:*}\nFROM ${2:table}\nWHERE ${0};',
      },
      {
        label: 'insert',
        detail: 'INSERT INTO … VALUES',
        body: 'INSERT INTO ${1:table} (${2:columns})\nVALUES (${0});',
      },
      {
        label: 'update',
        detail: 'UPDATE … SET … WHERE',
        body: 'UPDATE ${1:table}\nSET ${2:column} = ${3:value}\nWHERE ${0};',
      },
      {
        label: 'delete',
        detail: 'DELETE FROM … WHERE',
        body: 'DELETE FROM ${1:table}\nWHERE ${0};',
      },
      {
        label: 'create',
        detail: 'CREATE TABLE',
        body: 'CREATE TABLE ${1:name} (\n\t${2:id} INTEGER PRIMARY KEY,\n\t${0}\n);',
      },
      {
        label: 'join',
        detail: 'JOIN … ON',
        body: 'JOIN ${1:table} ON ${2:a}.${3:id} = ${4:b}.${0:id}',
      },
    ],
  },

  shell: {
    keywords: words(`if then else elif fi case esac for select while until do done in function
      return exit break continue local export readonly declare unset shift source alias echo
      printf read cd pwd ls grep sed awk cat test true false set eval exec trap wait mkdir rm cp
      mv chmod`),
    snippets: [
      {
        label: 'bash',
        detail: '#!/usr/bin/env bash',
        body: '#!/usr/bin/env bash\nset -euo pipefail\n\n${0}',
      },
      { label: 'if', detail: 'if … then … fi', body: 'if [ ${1:condition} ]; then\n\t${0}\nfi' },
      {
        label: 'for',
        detail: 'for … do … done',
        body: 'for ${1:item} in ${2:items}; do\n\t${0}\ndone',
      },
      {
        label: 'while',
        detail: 'while … do … done',
        body: 'while ${1:condition}; do\n\t${0}\ndone',
      },
      {
        label: 'case',
        detail: 'case … esac',
        body: 'case ${1:word} in\n\t${2:pattern})\n\t\t${0}\n\t\t;;\nesac',
      },
      { label: 'function', detail: 'function', body: '${1:name}() {\n\t${0}\n}' },
    ],
  },
}

/** Identifiers, by default: letters, digits and `_`, not starting with a digit. */
export const DEFAULT_WORD_PATTERN = /[A-Za-z_][A-Za-z0-9_]*/g

/** Snippet body for CodeMirror, which takes `$` literally unless a `{` follows. */
export function codemirrorSnippetBody(body: string): string {
  return body.replace(/\\\$/g, '$')
}
