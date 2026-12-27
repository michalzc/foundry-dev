# The release executable of Backlog.md. Upstream's flake builds it from source,
# with its own nixpkgs and several hundred npm derivations.
{
  lib,
  stdenvNoCC,
  fetchurl,
  autoPatchelfHook,
  writeShellApplication,
  curl,
  jq,
}:
let
  inherit (stdenvNoCC.hostPlatform) system isLinux;
  sources = lib.importJSON ./sources.json;
  assets = {
    x86_64-linux = "backlog-bun-linux-x64";
    aarch64-linux = "backlog-bun-linux-arm64";
    aarch64-darwin = "backlog-bun-darwin-arm64";
  };
in
stdenvNoCC.mkDerivation {
  pname = "backlog-md";
  inherit (sources) version;

  src = fetchurl {
    url = "https://github.com/MrLesk/Backlog.md/releases/download/v${sources.version}/${assets.${system}}";
    hash = sources.hashes.${system};
  };

  dontUnpack = true;
  # The application is embedded in the Bun executable, and stripping can remove it.
  dontStrip = true;
  nativeBuildInputs = lib.optional isLinux autoPatchelfHook;

  installPhase = ''
    runHook preInstall
    install -Dm755 "$src" "$out/bin/backlog"
    runHook postInstall
  '';

  # Pins the latest release in sources.json, with the hashes GitHub publishes.
  passthru.updateScript = writeShellApplication {
    name = "update-backlog-md";
    runtimeInputs = [
      curl
      jq
    ];
    text = ''
      file=nix/backlog-md/sources.json
      if [[ ! -f "$file" ]]; then
        echo "Run update-backlog-md from the root of the foundry-dev checkout." >&2
        exit 1
      fi
      release=$(curl -fsSL https://api.github.com/repos/MrLesk/Backlog.md/releases/latest)
      hashes='{}'
      while read -r system asset; do
        # Fails on a release without the asset or its digest.
        digest=$(jq -er --arg name "$asset" \
          '.assets[] | select(.name == $name) | .digest // empty | ltrimstr("sha256:")' <<< "$release") || {
          echo "The latest release has no SHA-256 digest for $asset." >&2
          exit 1
        }
        hash=$(nix hash convert --hash-algo sha256 --to sri "$digest")
        hashes=$(jq --arg system "$system" --arg hash "$hash" '.[$system] = $hash' <<< "$hashes")
      done <<'ASSETS'
      ${lib.concatStringsSep "\n" (lib.mapAttrsToList (name: asset: "${name} ${asset}") assets)}
      ASSETS
      old=$(jq -r .version "$file")
      updated=$(jq --argjson hashes "$hashes" \
        '{ version: (.tag_name | ltrimstr("v")), hashes: $hashes }' <<< "$release")
      printf '%s\n' "$updated" > "$file"
      echo "Backlog.md: $old -> $(jq -r .version "$file")"
    '';
  };

  meta = {
    description = "Markdown-based task manager for Git repositories";
    homepage = "https://github.com/MrLesk/Backlog.md";
    license = lib.licenses.mit;
    sourceProvenance = [ lib.sourceTypes.binaryNativeCode ];
    platforms = lib.attrNames assets;
    mainProgram = "backlog";
  };
}
