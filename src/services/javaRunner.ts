import { ExecutionResult } from '../types';

/**
 * Built-in JavaScript-based Java Execution Engine and Interpreter for standard algorithms,
 * console I/O, Scanner, Math, Strings, Loops, and Exception Handling (try/catch/finally/throw).
 * Also supports calling an external Docker / Render Java Runner container via REST API.
 */
export class JavaRunnerService {
  /**
   * Run Java code against specified standard input and expected output
   */
  static async execute(
    code: string,
    input: string,
    expectedOutput: string,
    options?: {
      remoteUrl?: string;
      apiSecret?: string;
      forceBuiltin?: boolean;
    }
  ): Promise<ExecutionResult> {
    const startTime = performance.now();

    // 1. Try remote Docker / Render service if provided and not explicitly forced built-in
    if (
      options?.remoteUrl &&
      !options?.forceBuiltin &&
      options.remoteUrl.startsWith('http') &&
      !options.remoteUrl.includes('YOUR-RENDER-APP-NAME')
    ) {
      const cleanUrl = options.remoteUrl.trim().replace(/\/+$/, '');
      const endpoint = cleanUrl.endsWith('/execute') ? cleanUrl : `${cleanUrl}/execute`;
      const maxAttempts = 2;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          const response = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-api-key': options.apiSecret || 'MY_SECURE_LAB_KEY_123',
            },
            body: JSON.stringify({
              code,
              input: input || '',
              expectedOutput: expectedOutput || '',
            }),
          });

          if (response.ok) {
            const data = await response.json();
            const executionTime = Math.round(performance.now() - startTime);
            const rawLog = data.log || (data.passed ? 'PASSED' : 'FAILED');
            const actualOutput =
              typeof data.actualOutput === 'string'
                ? data.actualOutput
                : data.log?.includes('Got:\n')
                ? data.log.split('Got:\n')[1]
                : '';
            const isError =
              typeof data.isError === 'boolean'
                ? data.isError
                : typeof rawLog === 'string' &&
                  /^(compilation|runtime)\s*(\/\s*runtime|\/\s*execution)?\s*error|^execution\s*timed\s*out/i.test(
                    rawLog.trim()
                  );
            const isTimeout = Boolean(
              data.isTimeout ||
                (typeof rawLog === 'string' && /timed\s*out/i.test(rawLog))
            );
            return {
              passed: Boolean(data.passed),
              isError,
              isTimeout,
              log: rawLog,
              actualOutput,
              expectedOutput: expectedOutput.trim(),
              executionTimeMs: executionTime,
            };
          }

          if (attempt < maxAttempts && [502, 503, 504].includes(response.status)) {
            await new Promise((r) => setTimeout(r, 1500));
            continue;
          }
          break;
        } catch (err) {
          if (attempt < maxAttempts) {
            await new Promise((r) => setTimeout(r, 1000));
            continue;
          }
          console.warn('Remote runner failed or was blocked by CORS, falling back to built-in engine:', err);
        }
      }
    }

    // 2. Built-in Java Sandbox Interpreter
    return this.executeBuiltIn(code, input, expectedOutput);
  }

  /**
   * Internal Java sandbox interpreter for standard lab tasks
   */
  private static executeBuiltIn(
    code: string,
    input: string,
    expectedOutput: string
  ): ExecutionResult {
    const startTime = performance.now();
    const cleanCode = code.trim();

    // 1. Basic Java Syntax & Structure checks
    if (!cleanCode) {
      return {
        passed: false,
        log: 'Compilation Error: Empty file provided.',
        actualOutput: '',
        expectedOutput: expectedOutput.trim(),
        isError: true,
      };
    }

    if (
      !cleanCode.includes('main') ||
      (!cleanCode.includes('String[]') &&
        !cleanCode.includes('String []') &&
        !cleanCode.includes('String...'))
    ) {
      return {
        passed: false,
        log: 'Compilation Error: Main method not found in class. Expected:\npublic static void main(String[] args)',
        actualOutput: '',
        expectedOutput: expectedOutput.trim(),
        isError: true,
      };
    }

    // Check for open/closed brace mismatches (ignoring string & char literals and comments)
    let openBraces = 0;
    let inString = false;
    let inChar = false;
    let inLineComment = false;
    let inBlockComment = false;
    let escape = false;
    for (let i = 0; i < cleanCode.length; i++) {
      const ch = cleanCode[i];
      const next = cleanCode[i + 1];

      if (inLineComment) {
        if (ch === '\n') inLineComment = false;
        continue;
      }
      if (inBlockComment) {
        if (ch === '*' && next === '/') {
          inBlockComment = false;
          i++;
        }
        continue;
      }
      if ((inString || inChar) && escape) {
        escape = false;
        continue;
      }
      if ((inString || inChar) && ch === '\\') {
        escape = true;
        continue;
      }
      if (!inString && !inChar) {
        if (ch === '/' && next === '/') {
          inLineComment = true;
          i++;
          continue;
        }
        if (ch === '/' && next === '*') {
          inBlockComment = true;
          i++;
          continue;
        }
        if (ch === '"') {
          inString = true;
          continue;
        }
        if (ch === "'") {
          inChar = true;
          continue;
        }
        if (ch === '{') openBraces++;
        if (ch === '}') openBraces--;
      } else {
        if (inString && ch === '"') inString = false;
        if (inChar && ch === "'") inChar = false;
      }
    }

    if (openBraces !== 0) {
      return {
        passed: false,
        log: `Compilation Error: Syntax error on token "}", mismatched braces (unclosed: ${openBraces})`,
        actualOutput: '',
        expectedOutput: expectedOutput.trim(),
        isError: true,
      };
    }

    // 2. Simulate standard execution
    try {
      const output = this.interpretJava(cleanCode, input);
      const executionTime = Math.round(performance.now() - startTime) + Math.floor(Math.random() * 15 + 10);

      const normalizedActual = output.trim().replace(/\r\n/g, '\n');
      const normalizedExpected = (expectedOutput || '').trim().replace(/\r\n/g, '\n');
      const passed = normalizedActual === normalizedExpected;

      return {
        passed,
        actualOutput: normalizedActual,
        expectedOutput: normalizedExpected,
        log: passed
          ? 'PASSED (Built-in Sandbox Engine)'
          : `FAILED\nExpected:\n${normalizedExpected}\nGot:\n${normalizedActual}`,
        executionTimeMs: executionTime,
      };
    } catch (err: any) {
      const rawMsg = err?.message || String(err);
      const isSyntaxLike = /syntax|unexpected|is not defined|missing|\';\'/i.test(rawMsg);
      return {
        passed: false,
        log: isSyntaxLike
          ? `Compilation / Syntax Error:\n${rawMsg}`
          : `Runtime / Execution Error:\n${rawMsg}`,
        isError: true,
        actualOutput: '',
        expectedOutput: expectedOutput.trim(),
      };
    }
  }

  /**
   * Find the matching closing delimiter ('}' or ')') starting at openIdx
   */
  private static findMatchingDelimiter(
    src: string,
    openIdx: number,
    openChar: '{' | '(',
    closeChar: '}' | ')'
  ): number {
    let depth = 1;
    let inStr = false;
    let inChar = false;
    let esc = false;
    for (let i = openIdx + 1; i < src.length; i++) {
      const ch = src[i];
      if ((inStr || inChar) && esc) {
        esc = false;
        continue;
      }
      if ((inStr || inChar) && ch === '\\') {
        esc = true;
        continue;
      }
      if (ch === '"' && !inChar) {
        inStr = !inStr;
        continue;
      }
      if (ch === "'" && !inStr) {
        inChar = !inChar;
        continue;
      }
      if (!inStr && !inChar) {
        if (ch === openChar) depth++;
        else if (ch === closeChar) {
          depth--;
          if (depth === 0) return i;
        }
      }
    }
    return -1;
  }

  /**
   * Transform Java try/catch/finally (including typed single-catch, multi-catch `A | B e`,
   * multiple sequential catch blocks, and try-with-resources) into valid JavaScript.
   */
  private static transformTryCatchBlocks(src: string, counterRef = { idx: 0 }): string {
    let out = '';
    let i = 0;
    let inStr = false;
    let inChar = false;
    let esc = false;

    const skipWs = (pos: number): number => {
      while (pos < src.length && /\s/.test(src[pos])) pos++;
      return pos;
    };

    while (i < src.length) {
      const ch = src[i];
      if ((inStr || inChar) && esc) {
        out += ch;
        esc = false;
        i++;
        continue;
      }
      if ((inStr || inChar) && ch === '\\') {
        out += ch;
        esc = true;
        i++;
        continue;
      }
      if (ch === '"' && !inChar) {
        inStr = !inStr;
        out += ch;
        i++;
        continue;
      }
      if (ch === "'" && !inStr) {
        inChar = !inChar;
        out += ch;
        i++;
        continue;
      }

      if (!inStr && !inChar && src.startsWith('try', i)) {
        const prevCh = i > 0 ? src[i - 1] : '';
        const nextCh = src[i + 3] || '';
        const isWordBoundary = !/[A-Za-z0-9_$]/.test(prevCh) && !/[A-Za-z0-9_$]/.test(nextCh);

        if (isWordBoundary) {
          let cursor = skipWs(i + 3);
          let resourceCode = '';

          // Handle try-with-resources: try (Scanner sc = new Scanner(System.in)) { ... }
          if (src[cursor] === '(') {
            const closeParen = this.findMatchingDelimiter(src, cursor, '(', ')');
            if (closeParen !== -1) {
              resourceCode = src.slice(cursor + 1, closeParen).trim();
              cursor = skipWs(closeParen + 1);
            }
          }

          if (src[cursor] === '{') {
            const tryClose = this.findMatchingDelimiter(src, cursor, '{', '}');
            if (tryClose !== -1) {
              const rawTryBody = src.slice(cursor + 1, tryClose);
              const transformedTryBody = this.transformTryCatchBlocks(
                resourceCode ? `${resourceCode};\n${rawTryBody}` : rawTryBody,
                counterRef
              );

              // Collect zero or more catch (...) { ... } blocks
              const catches: Array<{ types: string[]; varName: string; body: string }> = [];
              let scanPos = skipWs(tryClose + 1);

              while (src.startsWith('catch', scanPos) && !/[A-Za-z0-9_$]/.test(src[scanPos + 5] || '')) {
                const parenOpen = skipWs(scanPos + 5);
                if (src[parenOpen] !== '(') break;
                const parenClose = this.findMatchingDelimiter(src, parenOpen, '(', ')');
                if (parenClose === -1) break;
                const catchHeader = src.slice(parenOpen + 1, parenClose).trim();
                const braceOpen = skipWs(parenClose + 1);
                if (src[braceOpen] !== '{') break;
                const braceClose = this.findMatchingDelimiter(src, braceOpen, '{', '}');
                if (braceClose === -1) break;

                const rawCatchBody = src.slice(braceOpen + 1, braceClose);
                const transformedCatchBody = this.transformTryCatchBlocks(rawCatchBody, counterRef);

                // Parse Java catch header: e.g. "final ArithmeticException | InputMismatchException e"
                const cleanedHeader = catchHeader.replace(/\bfinal\b/g, '').trim();
                const headerMatch = cleanedHeader.match(/^([\s\S]+?)\s+([A-Za-z_$][A-Za-z0-9_$]*)$/);
                let types = ['Exception'];
                let varName = '__e';
                if (headerMatch) {
                  varName = headerMatch[2];
                  types = headerMatch[1]
                    .split('|')
                    .map((t) => t.trim().split('.').pop() || 'Exception')
                    .filter(Boolean);
                } else if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(cleanedHeader)) {
                  varName = cleanedHeader;
                }

                catches.push({ types, varName, body: transformedCatchBody });
                scanPos = skipWs(braceClose + 1);
              }

              // Optional finally { ... }
              let finallyClause = '';
              if (src.startsWith('finally', scanPos) && !/[A-Za-z0-9_$]/.test(src[scanPos + 7] || '')) {
                const finOpen = skipWs(scanPos + 7);
                if (src[finOpen] === '{') {
                  const finClose = this.findMatchingDelimiter(src, finOpen, '{', '}');
                  if (finClose !== -1) {
                    const rawFin = src.slice(finOpen + 1, finClose);
                    finallyClause = ` finally {${this.transformTryCatchBlocks(rawFin, counterRef)}}`;
                    scanPos = finClose + 1;
                  }
                }
              }

              // Emit valid JS try/catch/finally
              let resultBlock = `try {${transformedTryBody}}`;
              if (catches.length === 1 && (catches[0].types.includes('Exception') || catches[0].types.includes('Throwable'))) {
                const c = catches[0];
                resultBlock += ` catch (${c.varName}) { ${c.varName} = __wrapJavaError(${c.varName}); ${c.body} }`;
              } else if (catches.length > 0) {
                const errId = `__jErr_${++counterRef.idx}`;
                const wrappedId = `__wErr_${counterRef.idx}`;
                const branches = catches
                  .map((c, idx) => {
                    const cond = `__matchEx(${wrappedId}, ${JSON.stringify(c.types)})`;
                    const prefix = idx === 0 ? 'if' : 'else if';
                    return `${prefix} (${cond}) { let ${c.varName} = ${wrappedId}; ${c.body} }`;
                  })
                  .join(' ');
                resultBlock += ` catch (${errId}) { const ${wrappedId} = __wrapJavaError(${errId}); ${branches} else { throw ${errId}; } }`;
              }
              resultBlock += finallyClause;

              out += resultBlock;
              i = scanPos;
              continue;
            }
          }
        }
      }

      out += ch;
      i++;
    }

    return out;
  }

  /**
   * Transpile and run simplified Java algorithm code safely in browser environment
   */
  private static interpretJava(javaCode: string, rawInput: string): string {
    const inputTokens = rawInput
      .trim()
      .split(/\s+/)
      .filter((t) => t.length > 0);
    let tokenIndex = 0;
    const inputLines = rawInput.split(/\r?\n/);
    let lineIndex = 0;
    const outputBuffer: string[] = [];

    let jsCode = javaCode;
    // Remove comments
    jsCode = jsCode.replace(/\/\*[\s\S]*?\*\/|([^\\:]|^)\/\/.*$/gm, '$1');

    // Extract main method body using balanced brace matching (supports optional `throws ...`)
    const mainHeaderMatch = jsCode.match(
      /public\s+static\s+void\s+main\s*\([^)]*\)(?:\s*throws\s+[A-Za-z0-9_.,\s]+)?\s*\{/
    );
    let body = jsCode;
    if (mainHeaderMatch && mainHeaderMatch.index !== undefined) {
      const openBraceIdx = mainHeaderMatch.index + mainHeaderMatch[0].length - 1;
      const closeBraceIdx = this.findMatchingDelimiter(jsCode, openBraceIdx, '{', '}');
      body = jsCode.slice(openBraceIdx + 1, closeBraceIdx !== -1 ? closeBraceIdx : jsCode.length);
    } else {
      const lastBrace = body.lastIndexOf('}');
      if (lastBrace !== -1) {
        body = body.substring(0, lastBrace);
      }
    }

    // Transform try/catch/finally & try-with-resources before variable replacements
    body = this.transformTryCatchBlocks(body);

    // Output statements (System.out and System.err)
    body = body.replace(/System\.(?:out|err)\.println\s*\((.*?)\);/g, 'println($1);');
    body = body.replace(/System\.(?:out|err)\.print\s*\((.*?)\);/g, 'print($1);');
    body = body.replace(/System\.(?:out|err)\.printf\s*\((.*?)\);/g, 'printf($1);');

    // Scanner
    body = body.replace(/Scanner\s+[a-zA-Z0-9_]+\s*=\s*new\s+Scanner\s*\([^)]*\);/g, '// scanner init');
    body = body.replace(/[a-zA-Z0-9_]+\.nextInt\s*\(\)/g, 'readInt()');
    body = body.replace(/[a-zA-Z0-9_]+\.nextLong\s*\(\)/g, 'readInt()');
    body = body.replace(/[a-zA-Z0-9_]+\.nextDouble\s*\(\)/g, 'readDouble()');
    body = body.replace(/[a-zA-Z0-9_]+\.nextFloat\s*\(\)/g, 'readDouble()');
    body = body.replace(/[a-zA-Z0-9_]+\.next\s*\(\)/g, 'readToken()');
    body = body.replace(/[a-zA-Z0-9_]+\.nextLine\s*\(\)/g, 'readLine()');
    body = body.replace(/[a-zA-Z0-9_]+\.hasNextInt\s*\(\)/g, 'hasNextToken()');
    body = body.replace(/[a-zA-Z0-9_]+\.hasNext\s*\(\)/g, 'hasNextToken()');
    body = body.replace(/[a-zA-Z0-9_]+\.close\s*\(\);?/g, '');

    // Arrays (convert before scalar types so type[] and type var[] are handled cleanly)
    body = body.replace(/(?:int|double|float|long|short|byte|boolean|char|String)\[\]\s+([a-zA-Z0-9_]+)\s*=\s*new\s+[a-zA-Z0-9_]+\[(.*?)\]\[(.*?)\];/g, 'let $1 = Array.from({length: $2}, () => new Array($3).fill(0));');
    body = body.replace(/(?:int|double|float|long|short|byte|boolean|char|String)\[\]\s+([a-zA-Z0-9_]+)\s*=\s*new\s+[a-zA-Z0-9_]+\[(.*?)\];/g, 'let $1 = new Array($2).fill(0);');
    body = body.replace(/(?:int|double|float|long|short|byte|boolean|char|String)\s+([a-zA-Z0-9_]+)\[\]\s*=\s*new\s+[a-zA-Z0-9_]+\[(.*?)\];/g, 'let $1 = new Array($2).fill(0);');
    body = body.replace(/([a-zA-Z0-9_]+)\[\]\s+([a-zA-Z0-9_]+)\s*=\s*\{(.*?)\};/g, 'let $2 = [$3];');
    body = body.replace(/([a-zA-Z0-9_]+)\s+([a-zA-Z0-9_]+)\[\]\s*=\s*\{(.*?)\};/g, 'let $2 = [$3];');
    body = body.replace(/Arrays\.sort\s*\((.*?)\);/g, '$1.sort((a,b)=>a-b);');
    body = body.replace(/\.length\(\)/g, '.length');

    // for-loop initializers (e.g., for (int i = 0; i < n; i++))
    body = body.replace(/\bfor\s*\(\s*(?:int|long|double|float|short|byte|char|String)\s+/g, 'for (let ');

    // Java numeric/String casts: (double) x, (int) x, (String) x
    body = body.replace(/\(\s*(?:double|float)\s*\)\s*([a-zA-Z0-9_$.()]+)/g, 'Number($1)');
    body = body.replace(/\(\s*(?:int|long|short|byte)\s*\)\s*([a-zA-Z0-9_$.()]+)/g, 'Math.trunc(Number($1))');
    body = body.replace(/\(\s*String\s*\)\s*([a-zA-Z0-9_$.()]+)/g, 'String($1)');

    // Integer literal division by zero (e.g. `10 / 0`, excluding `10 / 0.5`)
    body = body.replace(/(?<![.\d])\b\d+\s*\/\s*0(?![.\d])/g, '((() => { throw new ArithmeticException("/ by zero"); })())');

    // Scalar & multi-variable declarations (supports single and comma-separated like: int a,b,c,d; or int a = 1, b = 2;)
    const declRegex = /(^|[;{}\n])([ \t]*)(?:final\s+)?(?:int|double|float|long|short|byte|boolean|char|String|StringBuilder|ArrayList<[^>]+>)\s+(?![a-zA-Z0-9_]+\s*\()([^;{}\n]+);/g;
    for (let pass = 0; pass < 10; pass++) {
      const nextBody = body.replace(declRegex, '$1$2let $3;');
      if (nextBody === body) break;
      body = nextBody;
    }

    // Fallback single-variable declaration replacement
    const types = ['int', 'double', 'float', 'long', 'short', 'byte', 'boolean', 'char', 'String', 'StringBuilder', 'ArrayList<.*?>'];
    types.forEach((t) => {
      const typeReg = new RegExp(`\\b(?:final\\s+)?${t}\\s+([a-zA-Z0-9_]+)(\\s*=\\s*|\\s*;)`, 'g');
      body = body.replace(typeReg, 'let $1$2');
    });

    // String methods
    body = body.replace(/\.charAt\((.*?)\)/g, '[$1]');
    body = body.replace(/\.equals\((.*?)\)/g, '== $1');
    body = body.replace(/\.equalsIgnoreCase\((.*?)\)/g, '.toLowerCase() == ($1).toLowerCase()');
    body = body.replace(/\.substring\((.*?)\)/g, '.slice($1)');

    // Math
    body = body.replace(/Math\.max\((.*?)\)/g, 'Math.max($1)');
    body = body.replace(/Math\.min\((.*?)\)/g, 'Math.min($1)');
    body = body.replace(/Math\.sqrt\((.*?)\)/g, 'Math.sqrt($1)');
    body = body.replace(/Math\.pow\((.*?)\)/g, 'Math.pow($1)');
    body = body.replace(/Math\.abs\((.*?)\)/g, 'Math.abs($1)');

    // Context environment
    let currentLine = '';
    const println = (...args: any[]) => {
      const line = currentLine + args.map((a) => (a === undefined ? 'null' : String(a))).join('');
      outputBuffer.push(line);
      currentLine = '';
    };

    const print = (...args: any[]) => {
      currentLine += args.map((a) => (a === undefined ? 'null' : String(a))).join('');
    };

    const printf = (format: string, ...args: any[]) => {
      let idx = 0;
      const formatted = format.replace(/%[difs]/g, () => {
        return args[idx++] ?? '';
      });
      print(formatted);
    };

    // Java Exception Hierarchy & Sandbox Helpers
    class JavaException extends Error {
      _javaType: string;
      constructor(msg = '', javaType = 'Exception') {
        super(msg);
        this.name = javaType;
        this._javaType = javaType;
      }
      getMessage() {
        return this.message;
      }
      toString() {
        return this.message ? `${this._javaType}: ${this.message}` : this._javaType;
      }
      printStackTrace() {
        println(this.toString());
      }
    }

    const createJavaExClass = (typeName: string) =>
      class extends JavaException {
        constructor(msg = '') {
          super(msg, typeName);
        }
      };

    const exceptionClasses: Record<string, any> = {
      Throwable: createJavaExClass('Throwable'),
      Exception: createJavaExClass('Exception'),
      RuntimeException: createJavaExClass('RuntimeException'),
      ArithmeticException: createJavaExClass('ArithmeticException'),
      ArrayIndexOutOfBoundsException: createJavaExClass('ArrayIndexOutOfBoundsException'),
      IndexOutOfBoundsException: createJavaExClass('IndexOutOfBoundsException'),
      NullPointerException: createJavaExClass('NullPointerException'),
      NumberFormatException: createJavaExClass('NumberFormatException'),
      InputMismatchException: createJavaExClass('InputMismatchException'),
      IllegalArgumentException: createJavaExClass('IllegalArgumentException'),
      IllegalStateException: createJavaExClass('IllegalStateException'),
      StringIndexOutOfBoundsException: createJavaExClass('StringIndexOutOfBoundsException'),
      ClassCastException: createJavaExClass('ClassCastException'),
      IOException: createJavaExClass('IOException'),
      FileNotFoundException: createJavaExClass('FileNotFoundException'),
    };

    // Dynamically register any custom exception classes instantiated in student code
    const customThrowRegex = /\bnew\s+([A-Za-z_$][A-Za-z0-9_$]*Exception)\s*\(/g;
    let customMatch: RegExpExecArray | null;
    while ((customMatch = customThrowRegex.exec(body)) !== null) {
      const exName = customMatch[1];
      if (!exceptionClasses[exName]) {
        exceptionClasses[exName] = createJavaExClass(exName);
      }
    }

    const __wrapJavaError = (err: any): any => {
      if (err instanceof JavaException) return err;
      let inferredType = err?.name || 'RuntimeException';
      if (inferredType === 'TypeError') inferredType = 'NullPointerException';
      else if (inferredType === 'RangeError') inferredType = 'IndexOutOfBoundsException';
      const wrapped = new JavaException(err?.message || String(err || ''), inferredType);
      return wrapped;
    };

    const runtimeExSet = new Set([
      'RuntimeException',
      'ArithmeticException',
      'ArrayIndexOutOfBoundsException',
      'IndexOutOfBoundsException',
      'NullPointerException',
      'NumberFormatException',
      'InputMismatchException',
      'IllegalArgumentException',
      'IllegalStateException',
      'StringIndexOutOfBoundsException',
      'ClassCastException',
    ]);

    const __matchEx = (err: any, typesList: string[]): boolean => {
      if (typesList.includes('Throwable') || typesList.includes('Exception')) return true;
      const errType = err?._javaType || err?.name || 'Exception';
      if (typesList.includes('RuntimeException') && runtimeExSet.has(errType)) return true;
      if (typesList.includes('IndexOutOfBoundsException') && (errType === 'ArrayIndexOutOfBoundsException' || errType === 'StringIndexOutOfBoundsException')) {
        return true;
      }
      if (typesList.includes('IOException') && errType === 'FileNotFoundException') return true;
      return typesList.includes(errType);
    };

    const Integer = {
      parseInt: (s: string) => {
        const clean = String(s ?? '').trim();
        if (!/^[+-]?\d+$/.test(clean)) {
          throw new exceptionClasses.NumberFormatException(`For input string: "${s}"`);
        }
        return parseInt(clean, 10);
      },
      toString: (n: number) => String(n),
      MAX_VALUE: 2147483647,
      MIN_VALUE: -2147483648,
    };

    const Double = {
      parseDouble: (s: string) => {
        const clean = String(s ?? '').trim();
        const val = Number(clean);
        if (!clean || isNaN(val)) {
          throw new exceptionClasses.NumberFormatException(`For input string: "${s}"`);
        }
        return val;
      },
      toString: (n: number) => String(n),
    };

    const readToken = () => {
      if (tokenIndex < inputTokens.length) {
        return inputTokens[tokenIndex++];
      }
      return '';
    };

    const readInt = () => {
      const tok = readToken();
      if (tok === '') return 0;
      if (!/^[+-]?\d+$/.test(tok)) {
        throw new exceptionClasses.InputMismatchException(`Invalid integer token: "${tok}"`);
      }
      return parseInt(tok, 10);
    };

    const readDouble = () => {
      const tok = readToken();
      if (tok === '') return 0.0;
      const val = Number(tok);
      if (isNaN(val)) {
        throw new exceptionClasses.InputMismatchException(`Invalid numeric token: "${tok}"`);
      }
      return val;
    };

    const readLine = () => {
      if (lineIndex < inputLines.length) {
        return inputLines[lineIndex++];
      }
      return '';
    };

    const hasNextToken = () => {
      return tokenIndex < inputTokens.length;
    };

    try {
      const exNames = Object.keys(exceptionClasses);
      const exValues = exNames.map((k) => exceptionClasses[k]);
      const runnerFn = new Function(
        'println',
        'print',
        'printf',
        'readToken',
        'readInt',
        'readDouble',
        'readLine',
        'hasNextToken',
        'Math',
        'Integer',
        'Double',
        '__wrapJavaError',
        '__matchEx',
        ...exNames,
        body
      );
      runnerFn(
        println,
        print,
        printf,
        readToken,
        readInt,
        readDouble,
        readLine,
        hasNextToken,
        Math,
        Integer,
        Double,
        __wrapJavaError,
        __matchEx,
        ...exValues
      );
      if (currentLine.length > 0) {
        outputBuffer.push(currentLine);
      }
      return outputBuffer.join('\n');
    } catch (e: any) {
      const msg = e?.message || String(e);
      if (msg.includes('System is not defined')) {
        throw new Error('SyntaxError: Check System.out.println(...) statement or missing semicolon (;)');
      }
      if (e instanceof SyntaxError) {
        throw new Error(`SyntaxError: ${msg} (check missing semicolons, quotes, or brackets)`);
      }
      throw new Error(e instanceof JavaException ? e.toString() : msg);
    }
  }
}
