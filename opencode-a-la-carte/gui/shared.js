/**
 * Shared helpers used by both halves of opencode-a-la-carte.
 *
 * WHAT THIS FILE IS
 * Plain JavaScript with no OpenCode API calls. It turns the user's `utilities` configuration
 * into a safe list of external-app launchers and expands their folder arguments.
 *
 * WHY IT EXISTS
 * The application half registers the native menu bar, while each window half performs actions.
 * Both halves read the same plugin options, so parsing them in one place prevents the menu and
 * the action from disagreeing. The fixed PowerShell launcher text also lives here so tests can
 * exercise the exact script used at runtime.
 */

// Built-in utilities appear when the user has not supplied a `utilities` option.
// Each value is a short alias handled by the Windows launcher: code = Microsoft Visual Studio Code,
// idea = IntelliJ IDEA, rebased = Rebased, wt = Windows Terminal.
const DEFAULT_UTILITIES = {
    "💡 IntelliJ IDEA": "idea",
    "🤖 Code": "code",
    "🔀 Rebased": "rebased",
    "🖥️ Windows Terminal": "wt",
};

// Configuration limits keep a malformed or accidental large object from making an unwieldy menu
// or a huge process environment variable. They are far above any normal personal utility list.
const MAX_UTILITIES = 40;
const MAX_LABEL_LENGTH = 80;
const MAX_COMMAND_LENGTH = 2048;
const MAX_ARGS = 32;
const MAX_ARG_LENGTH = 2048;

// Menu-friendly aliases for the built-in installation finders. Matching is case-insensitive and
// only applies when the whole command is a bare alias (not a path such as C:\Tools\code.exe).
const ALIASES = {
    code: "vscode",
    vscode: "vscode",
    idea: "idea",
    rebased: "rebased",
    wt: "wt",
};

// Check that a value is a plain one-line string within the given length limit. Newlines and NUL
// characters are rejected because they cannot belong to an executable name or an argument here.
function cleanText(value, what, maxLength) {
    if (typeof value !== "string") throw new Error(`${what} must be a string`);
    const text = value.trim();
    if (!text) throw new Error(`${what} cannot be empty`);
    if (text.length > maxLength) throw new Error(`${what} is too long`);
    if (/[\r\n\0]/.test(text)) throw new Error(`${what} cannot contain a line break`);
    return text;
}

// Turn one configured value into an entry. A string is either a built-in alias or an executable
// name/path. An object can add arguments; the placeholder {folder} is replaced with the project
// folder, and when no argument contains it the folder is appended as the last argument.
function normalizeEntry(label, raw) {
    let command;
    let args = null;
    let preset = "";

    if (typeof raw === "string") {
        command = cleanText(raw, "utility", MAX_COMMAND_LENGTH);
    } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        command = cleanText(raw.command, "command", MAX_COMMAND_LENGTH);
        if (raw.args !== undefined) {
            if (!Array.isArray(raw.args)) throw new Error("args must be an array of strings");
            if (raw.args.length > MAX_ARGS) throw new Error(`args may contain at most ${MAX_ARGS} items`);
            args = raw.args.map((part, index) => cleanText(part, `args[${index}]`, MAX_ARG_LENGTH));
        }
    } else {
        throw new Error("value must be an executable name/path or an object with a command");
    }

    // Only a bare alias selects a built-in finder. A path like C:\Tools\code.exe stays a literal
    // executable, and the user can always force a literal executable with an object if needed.
    const key = command.toLowerCase();
    const alias = typeof ALIASES[key] === "string" ? ALIASES[key] : "";
    preset = alias;
    if (preset === "wt" && args === null) args = ["-d", "{folder}"];
    if (args === null) args = [];
    return { label, preset, command: preset ? "" : command, args };
}

/**
 * Read external utilities from the plugin's OpenCode options.
 *
 * `options.utilities` is an object whose keys are menu labels and whose values are utility
 * strings or `{ command, args }` objects. When the property is absent, four built-in defaults
 * are returned. When it is present (even an empty object), it replaces those defaults so users
 * can remove tools they do not have. Invalid entries are skipped and described in `errors`.
 * Returns `{ entries, errors }`.
 */
function readUtilityConfig(options) {
    // No utilities option (or no options at all) means the standard four launchers.
    const hasUtilities = Boolean(options) && typeof options === "object" && Object.keys(options).includes("utilities");
    if (!hasUtilities) {
        const entries = [];
        for (const label of Object.keys(DEFAULT_UTILITIES)) {
            entries.push(normalizeEntry(label, DEFAULT_UTILITIES[label]));
        }
        return { entries, errors: [] };
    }

    const map = options.utilities;
    if (!map || typeof map !== "object" || Array.isArray(map)) {
        return { entries: [], errors: ["The 'utilities' option must be an object mapping menu labels to utilities"] };
    }
    const labels = Object.keys(map);
    if (labels.length > MAX_UTILITIES) {
        return { entries: [], errors: [`The 'utilities' option may list at most ${MAX_UTILITIES} entries`] };
    }

    const entries = [];
    const errors = [];
    const seenLabels = new Set();
    for (const rawLabel of labels) {
        let label;
        try {
            label = cleanText(rawLabel, "menu label", MAX_LABEL_LENGTH);
        } catch (error) {
            errors.push(`Menu label "${rawLabel}": ${error.message}`);
            continue;
        }
        // OpenCode stores labels as plain object keys, so "Editor" and " Editor " are distinct
        // JSON keys but would show the same menu text. Reject the second one instead of creating
        // two indistinguishable items that might launch different tools.
        if (seenLabels.has(label)) {
            errors.push(`Menu label "${label}" is duplicated after trimming spaces`);
            continue;
        }
        seenLabels.add(label);
        try {
            entries.push(normalizeEntry(label, map[rawLabel]));
        } catch (error) {
            errors.push(`Utility "${label}": ${error.message}`);
        }
    }
    return { entries, errors };
}

// A stable fingerprint of one complete utility definition. Menu clicks carry this value rather
// than only an array position: if a window half reloads with a different configuration while the
// app half still shows the old menu, the old label cannot silently launch the new utility at the
// same index. Returns a JSON string safe to put in the in-process contract.
function utilityKey(entry) {
    return JSON.stringify([entry.label, entry.preset, entry.command, entry.args]);
}

// Expand an entry's arguments for one folder and optional clicked-session metadata. Every
// {folder} text is replaced; if the entry has no {folder}, the folder is appended as the final
// argument. Session-row utilities also replace {sessionId}, {sessionTitle} and {server} when that
// metadata is supplied; Go-menu launches leave those placeholders untouched. The result is a real
// argument list, never a command line joined into a shell string.
function utilityArguments(entry, folder, sessionContext) {
    const context = sessionContext && typeof sessionContext === "object" ? sessionContext : null;
    const placeholders = context
        ? [
              ["{sessionId}", String(context.sessionId ?? "")],
              ["{sessionTitle}", String(context.sessionTitle ?? "")],
              ["{server}", String(context.server ?? "")],
          ]
        : [];
    let replaced = false;
    const args = entry.args.map((part) => {
        let text = part;
        if (text.includes("{folder}")) {
            replaced = true;
            text = text.split("{folder}").join(folder);
        }
        for (const [placeholder, value] of placeholders) {
            if (text.includes(placeholder)) text = text.split(placeholder).join(value);
        }
        return text;
    });
    if (!replaced) args.push(folder);
    return args;
}

// Fixed launcher used for every external utility. All variable values arrive in environment
// variables, so a folder or command with quotes, spaces or Unicode is data, never PowerShell code.
// "vscode" finds Microsoft Visual Studio Code's Code.exe in its usual install folders or on PATH.
// "idea"/"rebased" use their Start Menu shortcut target (version-independent) with a fallback path.
// "wt" finds Windows Terminal's wt.exe. Anything else is a literal .exe/.com path or command name.
const UTILITY_LAUNCH_SCRIPT = [
    "$ErrorActionPreference = 'Stop'",
    "try {",
    "$dir = $env:OPENCODE_A_LA_CARTE_DIR",
    "$preset = $env:OPENCODE_A_LA_CARTE_PRESET",
    "$command = $env:OPENCODE_A_LA_CARTE_COMMAND",
    "$argList = @(ConvertFrom-Json -InputObject $env:OPENCODE_A_LA_CARTE_ARGS)",
    "if ([string]::IsNullOrWhiteSpace($dir) -or -not (Test-Path -LiteralPath $dir -PathType Container)) { throw 'The project folder does not exist' }",
    "$exe = $null",
    "if ($preset -eq 'idea' -or $preset -eq 'rebased') {",
    // PATH comes first, so a user-installed launcher (including JetBrains Toolbox shell
    // scripts exposing idea64.exe/idea.exe) wins over Start Menu shortcuts and fixed folders.
    "$names = if ($preset -eq 'idea') { @('idea64.exe', 'idea.exe', 'idea.com') } else { @('rebased64.exe', 'rebased.exe', 'rebased.com') }",
    "foreach ($name in $names) { $cmd = Get-Command -Name $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1; if ($cmd -and $cmd.Source -and (Test-Path -LiteralPath $cmd.Source -PathType Leaf)) { $exe = $cmd.Source; break } }",
    "if (-not $exe) {",
    "$shell = New-Object -ComObject WScript.Shell",
    "$roots = @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('CommonPrograms'))",
    "$filter = if ($preset -eq 'idea') { 'IntelliJ IDEA*.lnk' } else { 'Rebased*.lnk' }",
    "foreach ($lnk in @(Get-ChildItem -Path $roots -Recurse -Filter $filter -ErrorAction SilentlyContinue | Sort-Object Name -Descending)) { $target = $shell.CreateShortcut($lnk.FullName).TargetPath; if ($target -and (Test-Path -LiteralPath $target -PathType Leaf)) { $exe = $target; break } }",
    "}",
    "if (-not $exe -and $preset -eq 'idea') { $exe = Get-ChildItem -Path (Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'JetBrains') -Directory -Filter 'IntelliJ IDEA*' -ErrorAction SilentlyContinue | Sort-Object Name -Descending | ForEach-Object { Join-Path $_.FullName 'bin\\idea64.exe' } | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1 }",
    "if (-not $exe -and $preset -eq 'rebased') { $candidate = Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'detachhead\\Rebased\\bin\\rebased64.exe'; if (Test-Path -LiteralPath $candidate -PathType Leaf) { $exe = $candidate } }",
    "if (-not $exe) { $name = if ($preset -eq 'idea') { 'IntelliJ IDEA' } else { 'Rebased' }; throw ($name + ' is not installed') }",
    "} elseif ($preset -eq 'vscode') {",
    "$candidates = @((Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Programs\\Microsoft VS Code\\Code.exe'), (Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'Microsoft VS Code\\Code.exe'), (Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Microsoft VS Code\\Code.exe'))",
    "$exe = $candidates | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) } | Select-Object -First 1",
    "if (-not $exe) { $cmd = Get-Command 'code.exe' -ErrorAction SilentlyContinue | Select-Object -First 1; if ($cmd -and $cmd.Source) { $exe = $cmd.Source } }",
    "if (-not $exe) { $cmd = Get-Command 'code.cmd' -ErrorAction SilentlyContinue | Select-Object -First 1; if ($cmd -and $cmd.Source) { $candidate = Join-Path (Split-Path -Parent $cmd.Source) '..\\Code.exe'; if (Test-Path -LiteralPath $candidate -PathType Leaf) { $exe = (Resolve-Path -LiteralPath $candidate).Path } } }",
    "if (-not $exe) { throw 'Visual Studio Code (Code.exe) was not found in the usual install folders or on PATH' }",
    "} elseif ($preset -eq 'wt') {",
    "$cmd = Get-Command 'wt.exe' -ErrorAction SilentlyContinue | Select-Object -First 1",
    "if ($cmd -and $cmd.Source) { $exe = $cmd.Source }",
    "if (-not $exe) { throw 'Windows Terminal (wt.exe) was not found' }",
    "} else {",
    "if ([string]::IsNullOrWhiteSpace($command)) { throw 'The utility has no executable configured' }",
    "if (Test-Path -LiteralPath $command -PathType Leaf) { $exe = (Resolve-Path -LiteralPath $command).Path } else { $cmd = Get-Command -Name $command -ErrorAction SilentlyContinue | Select-Object -First 1; if ($cmd -and $cmd.Source) { $exe = $cmd.Source } }",
    "if (-not $exe) { throw ('Utility not found: ' + $command) }",
    "if ([System.IO.Path]::GetExtension($exe) -notin @('.exe', '.com')) { throw ('Utility is not an executable (.exe or .com): ' + $command) }",
    "}",
    "$psi = New-Object System.Diagnostics.ProcessStartInfo",
    "$psi.FileName = $exe",
    "$psi.WorkingDirectory = $dir",
    "$psi.UseShellExecute = $false",
    "foreach ($item in $argList) { if ($null -ne $item) { [void]$psi.ArgumentList.Add([string]$item) } }",
    "[void][System.Diagnostics.Process]::Start($psi)",
    "} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }",
].join("\n");

module.exports = { DEFAULT_UTILITIES, utilityKey, readUtilityConfig, utilityArguments, UTILITY_LAUNCH_SCRIPT };
