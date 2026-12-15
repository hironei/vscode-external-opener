# Release packaging helper called by publish.bat.
#   build : package the VSIX and create the release ZIP
#   clean : remove leftovers of an interrupted build (local files only)
# No Git or GitHub operations are performed here.
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('build', 'clean')]
    [string]$Mode
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$Root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..')).TrimEnd('\')
$Marker = '.publish-owned'
$PublishDir = Join-Path $Root 'publish'
$ArtifactDir = Join-Path $Root 'artifact'
$StageDir = Join-Path $PublishDir '.staging'
$ReleaseFiles = @('install.bat', 'README.md', 'LICENSE')

function Get-PackageInfo {
    $json = [IO.File]::ReadAllText((Join-Path $Root 'package.json'), [Text.Encoding]::UTF8) | ConvertFrom-Json
    if ($json.version -notmatch '^\d+\.\d+\.\d+$') { throw "Unsupported version in package.json: $($json.version)" }
    if ($json.name -notmatch '^[a-z0-9-]+$') { throw "Unsupported name in package.json: $($json.name)" }
    return $json
}

function Test-IsReparse([string]$Path) {
    $item = Get-Item -LiteralPath $Path -Force
    return [bool]($item.Attributes -band [IO.FileAttributes]::ReparsePoint)
}

# The path must be strictly inside the repository root, and no existing
# ancestor below the root may be a link.
function Assert-InsideRoot([string]$Path) {
    $full = [IO.Path]::GetFullPath($Path).TrimEnd('\')
    if (-not $full.StartsWith($Root + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw "Refusing a path outside the repository: $full"
    }
    $parent = [IO.Path]::GetDirectoryName($full)
    while ($parent -and $parent.Length -gt $Root.Length) {
        if ((Test-Path -LiteralPath $parent) -and (Test-IsReparse $parent)) {
            throw "Refusing a path below a link: $parent"
        }
        $parent = [IO.Path]::GetDirectoryName($parent)
    }
    return $full
}

# Walk the tree without following links; any link aborts the operation.
function Assert-NoLinks([string]$Path) {
    if (Test-IsReparse $Path) { throw "Refusing to touch a link: $Path" }
    if ((Get-Item -LiteralPath $Path -Force).PSIsContainer) {
        foreach ($child in @(Get-ChildItem -LiteralPath $Path -Force)) { Assert-NoLinks $child.FullName }
    }
}

# Remove a folder created by this script (it must contain the marker file).
# Returns 'removed', 'absent' or 'kept'.
function Remove-OwnedDirectory([string]$Path) {
    $full = Assert-InsideRoot $Path
    if (-not (Test-Path -LiteralPath $full)) { return 'absent' }
    if (-not (Test-Path -LiteralPath (Join-Path $full $Marker) -PathType Leaf)) { return 'kept' }
    Assert-NoLinks $full
    Remove-Item -LiteralPath $full -Recurse -Force
    if (Test-Path -LiteralPath $full) { throw "Could not remove: $full" }
    return 'removed'
}

function Remove-GeneratedFile([string]$Path) {
    $full = Assert-InsideRoot $Path
    if (-not (Test-Path -LiteralPath $full)) { return 'absent' }
    Assert-NoLinks $full
    if ((Get-Item -LiteralPath $full -Force).PSIsContainer) { throw "Expected a file: $full" }
    Remove-Item -LiteralPath $full -Force
    if (Test-Path -LiteralPath $full) { throw "Could not remove: $full" }
    return 'removed'
}

function New-OutputDirectory([string]$Path) {
    $full = Assert-InsideRoot $Path
    if (Test-Path -LiteralPath $full) {
        if (Test-IsReparse $full) { throw "Refusing a linked output folder: $full" }
    } else {
        New-Item -ItemType Directory -Path $full | Out-Null
    }
}

function Invoke-Clean {
    $pkg = Get-PackageInfo
    $partial = Join-Path $ArtifactDir ("{0}-v{1}.partial.zip" -f $pkg.name, $pkg.version)
    Write-Host "Keep   : release ZIP and source folder of the current version"
    $failed = $false
    foreach ($entry in @(@{ Path = $StageDir; Dir = $true }, @{ Path = $partial; Dir = $false })) {
        try {
            $result = if ($entry.Dir) { Remove-OwnedDirectory $entry.Path } else { Remove-GeneratedFile $entry.Path }
            if ($result -eq 'kept') { $result = 'kept (not created by publish.bat)' }
            Write-Host ("{0,-6} : {1}" -f $result, $entry.Path)
        } catch {
            Write-Host ("failed : {0} ({1})" -f $entry.Path, $_.Exception.Message)
            $failed = $true
        }
    }
    if ($failed) { exit 1 }
}

function Invoke-Build {
    $pkg = Get-PackageInfo
    $name = $pkg.name
    $version = $pkg.version
    $vsce = Join-Path $Root 'node_modules\@vscode\vsce\vsce'
    if (-not (Test-Path -LiteralPath $vsce -PathType Leaf)) { throw 'Development tools are missing. Run "npm ci" first.' }
    $node = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source

    New-OutputDirectory $PublishDir
    New-OutputDirectory $ArtifactDir

    # Fresh staging area (only a staging folder created by this script is removed).
    if ((Remove-OwnedDirectory $StageDir) -eq 'kept') { throw "Remove the unknown folder first: $StageDir" }
    New-Item -ItemType Directory -Path $StageDir | Out-Null
    Set-Content -LiteralPath (Join-Path $StageDir $Marker) -Value 'created by publish.bat' -Encoding ASCII

    $vsixName = "$name-$version.vsix"
    $vsix = Join-Path $StageDir $vsixName
    Push-Location -LiteralPath $Root
    try {
        & $node $vsce package --out $vsix
        if ($LASTEXITCODE -ne 0) { throw "vsce package failed with exit code $LASTEXITCODE" }
    } finally {
        Pop-Location
    }
    foreach ($file in $ReleaseFiles) {
        Copy-Item -LiteralPath (Join-Path $Root $file) -Destination $StageDir
    }

    $items = @($vsixName) + $ReleaseFiles | ForEach-Object { Join-Path $StageDir $_ }
    foreach ($item in $items) {
        if ((Get-Item -LiteralPath $item).Length -le 0) { throw "Empty release file: $item" }
    }

    $zip = Join-Path $ArtifactDir "$name-v$version.zip"
    $partial = Join-Path $ArtifactDir "$name-v$version.partial.zip"
    [void](Remove-GeneratedFile $partial)
    Compress-Archive -LiteralPath $items -DestinationPath $partial -CompressionLevel Optimal

    # Replace the previous output of the same version only after the new one is complete.
    $dest = Join-Path $PublishDir "$name-v$version"
    if ((Remove-OwnedDirectory $dest) -eq 'kept') { throw "Remove the unknown folder first: $dest" }
    Move-Item -LiteralPath $StageDir -Destination $dest
    [void](Remove-GeneratedFile $zip)
    Move-Item -LiteralPath $partial -Destination $zip

    $hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
    Write-Host "Source : $dest"
    Write-Host "ZIP    : $zip"
    Write-Host "SHA256 : $hash"
}

if ($Mode -eq 'clean') { Invoke-Clean } else { Invoke-Build }
exit 0
