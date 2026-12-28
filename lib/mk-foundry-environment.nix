# The factory: builds a project's Foundry package, launchers and development shell.
# `development` is validated here and serialised to a JSON file, the only
# configuration `tools/start-dev.mjs` gets.
{ nixpkgs }:
{
  system,
  foundry,
  nodejsMajor ? 24,
  port ? 32000,
  extraPackages ? [ ],
  shellHook ? "",
  development ? null,
}:
assert nixpkgs.lib.assertMsg (
  builtins.isInt port && port > 0 && port <= 65535
) "port must be an integer from 1 to 65535";
let
  pkgs = import nixpkgs {
    inherit system;
    config.allowUnfreePredicate =
      pkg:
      builtins.elem (nixpkgs.lib.getName pkg) [
        "foundryvtt"
        "FoundryVTT"
      ];
  };
  nodejs = pkgs.${"nodejs_${toString nodejsMajor}"};
  package = pkgs.callPackage ../nix/foundryvtt { inherit nodejs; } foundry;
  # The runtime files import each other, so they share one store directory.
  tools = pkgs.lib.fileset.toSource {
    root = ../tools;
    fileset = pkgs.lib.fileset.fileFilter (
      file: file.hasExt "mjs" && !(pkgs.lib.hasSuffix ".test.mjs" file.name)
    ) ../tools;
  };
  # docs/agents and docs/adr are about this repository, not its consumers.
  docsSource = pkgs.lib.fileset.toSource {
    root = ../docs;
    fileset = pkgs.lib.fileset.difference ../docs (
      pkgs.lib.fileset.unions [
        (pkgs.lib.fileset.maybeMissing ../docs/agents)
        (pkgs.lib.fileset.maybeMissing ../docs/adr)
      ]
    );
  };
  # README.md documents shared tool contracts for consuming projects.
  docs = pkgs.runCommand "foundry-dev-docs" { } ''
    mkdir -p "$out"
    cp -r --no-preserve=mode ${docsSource}/. "$out/"
    cp --no-preserve=mode ${../README.md} "$out/README.md"
  '';
  packsInUse = pkgs.writeShellApplication {
    name = "foundry-packs-in-use";
    text = ''
      exec ${nodejs}/bin/node ${tools}/packs-in-use.mjs "$@"
    '';
  };
  launcher = pkgs.writeShellApplication {
    name = "start-foundry";
    runtimeInputs = [
      pkgs.git
      pkgs.coreutils
      package
    ];
    text = ''
      dataPath="''${FOUNDRY_DATA_PATH:-}"
      if [[ -z "$dataPath" ]]; then
        if ! repositoryRoot=$(git rev-parse --show-toplevel 2>/dev/null); then
          echo "Run start-foundry inside the checkout or set FOUNDRY_DATA_PATH." >&2
          exit 1
        fi
        dataPath="$repositoryRoot/foundryvtt-data"
      fi

      port="''${FOUNDRY_PORT:-${toString port}}"
      if [[ ! "$port" =~ ^[0-9]{1,5}$ ]] || (( 10#$port < 1 || 10#$port > 65535 )); then
        echo "FOUNDRY_PORT must be an integer from 1 to 65535." >&2
        exit 1
      fi
      mkdir -p -- "$dataPath"
      dataPath=$(realpath -- "$dataPath")
      args=("--port=$port" "--dataPath=$dataPath" "--noupnp")
      if [[ -n "''${FOUNDRY_WORLD:-}" ]]; then
        args+=("--world=$FOUNDRY_WORLD")
      fi
      exec foundryvtt-${pkgs.lib.versions.major foundry.version} "''${args[@]}" "$@"
    '';
  };
  developmentConfig =
    {
      packageType,
      packageId,
      worldId,
      worldTitle,
      worldSystem ? if packageType == "system" then packageId else null,
      outputDirectory ? "build",
      buildCommand ? [
        "npm"
        "run"
        "build"
      ],
      watchCommand ? [
        "npm"
        "run"
        "dev"
      ],
      browserProfile ? ".dev/chromium",
      browserArgs ? [ ],
      debugPort ? 9222,
      autoJoin ? null,
      watchReady ? { },
      test ? null,
    }:
    let
      slug = value: builtins.isString value && builtins.match "[a-z0-9]+(-[a-z0-9]+)*" value != null;
      command =
        value:
        builtins.isList value
        && value != [ ]
        && builtins.all builtins.isString value
        && builtins.head value != "";
      nonempty = value: builtins.isString value && value != "";
      browserSwitch =
        value:
        builtins.isString value
        && builtins.match "--[a-z].*" value != null
        &&
          builtins.match "--(remote-debugging-.*|(user-data-dir|start-dev-session|headless)(=.*)?)" value
          == null;
      watchSettings =
        value:
        builtins.isAttrs value
        && builtins.all (
          name:
          if name == "wait" then
            builtins.isInt value.wait && value.wait >= 0 && value.wait <= 60000
          else
            builtins.elem name [
              "start"
              "ok"
              "error"
            ]
            && nonempty value.${name}
        ) (builtins.attrNames value);
      # Checks and completes development.test.
      testSettings =
        {
          suites,
          default ? builtins.attrNames suites,
          settings ? [ ],
          role ? "gm",
          collections ? null,
          allowedErrors ? [ ],
          allowedWorlds ? null,
          timeout ? 180000,
        }:
        assert pkgs.lib.assertMsg (
          builtins.isAttrs suites
          && suites != { }
          && builtins.all slug (builtins.attrNames suites)
          && builtins.all nonempty (builtins.attrValues suites)
        ) "development.test.suites must map lowercase slugs to file paths given as strings";
        assert pkgs.lib.assertMsg (
          builtins.isList default
          && default != [ ]
          && builtins.all (name: builtins.isString name && suites ? ${name}) default
        ) "development.test.default must be a nonempty list of configured suites";
        assert pkgs.lib.assertMsg (
          builtins.isList settings
          && builtins.all (name: builtins.isString name && builtins.match "[^.]+\\..+" name != null) settings
        ) "development.test.settings must be a list of \"namespace.key\" strings";
        assert pkgs.lib.assertMsg (builtins.elem role [
          "gm"
          "player"
        ]) "development.test.role must be gm or player";
        assert pkgs.lib.assertMsg (
          collections == null || builtins.isList collections && builtins.all nonempty collections
        ) "development.test.collections must be null or a list of document names";
        assert pkgs.lib.assertMsg (
          builtins.isList allowedErrors && builtins.all nonempty allowedErrors
        ) "development.test.allowedErrors must be a list of nonempty regular expressions";
        assert pkgs.lib.assertMsg (
          allowedWorlds == null
          || builtins.isList allowedWorlds && allowedWorlds != [ ] && builtins.all slug allowedWorlds
        ) "development.test.allowedWorlds must be null or a nonempty list of world ids (lowercase slugs)";
        assert pkgs.lib.assertMsg (
          builtins.isInt timeout && timeout >= 1 && timeout <= 3600000
        ) "development.test.timeout must be 1–3600000 milliseconds";
        {
          inherit
            suites
            default
            settings
            role
            collections
            allowedErrors
            allowedWorlds
            timeout
            ;
          esbuild = "${pkgs.esbuild}/bin/esbuild";
        };
    in
    assert pkgs.lib.assertMsg (builtins.elem packageType [
      "system"
      "module"
    ]) "development.packageType must be system or module";
    assert pkgs.lib.assertMsg (slug packageId && slug worldId && slug worldSystem)
      "development packageId, worldId, and worldSystem must be lowercase slugs; modules require worldSystem";
    assert pkgs.lib.assertMsg (
      nonempty worldTitle && nonempty outputDirectory && nonempty browserProfile
    ) "development titles and paths must be nonempty strings";
    assert pkgs.lib.assertMsg (
      command buildCommand && command watchCommand
    ) "development commands must be nonempty lists of string arguments";
    assert pkgs.lib.assertMsg (
      builtins.isInt debugPort && debugPort >= 1024 && debugPort <= 65535 && debugPort != port
    ) "development.debugPort must be 1024–65535 and different from port";
    assert pkgs.lib.assertMsg (
      autoJoin == null || nonempty autoJoin
    ) "development.autoJoin must be null or a nonempty user name";
    assert pkgs.lib.assertMsg (builtins.isList browserArgs && builtins.all browserSwitch browserArgs)
      "development.browserArgs must be a list of --switches, without those start-dev sets: --remote-debugging-*, --user-data-dir, --start-dev-session and --headless";
    assert pkgs.lib.assertMsg (watchSettings watchReady)
      "development.watchReady may only set start, ok and error, as nonempty regular expressions, and wait, as 0–60000 milliseconds";
    assert pkgs.lib.assertMsg (port >= 1024) "start-dev requires a Foundry port of at least 1024";
    {
      inherit
        packageType
        packageId
        worldId
        worldTitle
        worldSystem
        outputDirectory
        buildCommand
        watchCommand
        browserProfile
        browserArgs
        debugPort
        autoJoin
        watchReady
        port
        ;
      test = if test == null then null else testSettings test;
      foundryVersion = foundry.version;
      foundryLauncher = "${launcher}/bin/start-foundry";
      git = "${pkgs.git}/bin/git";
    };
  config = developmentConfig development;
  configFile = pkgs.writeText "start-dev-config.json" (builtins.toJSON config);
  devLauncher = pkgs.writeShellApplication {
    passthru = { inherit config configFile; };
    name = "start-dev";
    runtimeInputs = [
      nodejs
      launcher
      packsInUse
      pkgs.git
    ];
    text = ''
      exec ${nodejs}/bin/node ${tools}/start-dev.mjs ${configFile} "$@"
    '';
  };
  devShell = pkgs.mkShell {
    packages = [
      nodejs
      package
      launcher
      packsInUse
    ]
    ++ pkgs.lib.optional (development != null) devLauncher
    ++ extraPackages;
    shellHook = ''
      export FOUNDRY_APP_PATH="${package}/opt/foundryvtt-${package.version}"
      if [[ -f "$FOUNDRY_APP_PATH/resources/app/main.js" ]]; then
        export FOUNDRY_APP_PATH="$FOUNDRY_APP_PATH/resources/app"
      fi
      if repositoryRoot=$(${pkgs.git}/bin/git rev-parse --show-toplevel 2>/dev/null); then
        # Links target into the Git root as name, leaving a real file or directory alone.
        foundryDevLink() {
          local link="$repositoryRoot/$1"
          if [[ -e "$link" && ! -L "$link" ]]; then
            echo "Cannot create the $1 symlink: $link already exists and is not a symlink." >&2
          else
            ${pkgs.coreutils}/bin/ln -sfnT -- "$2" "$link"
          fi
        }
        foundryDevLink foundryvtt-api "$FOUNDRY_APP_PATH"
        foundryDevLink foundryvtt-api.md "${../docs/foundry-sources.md}"
        foundryDevLink foundry-dev-docs "${docs}"
        unset -f foundryDevLink
      fi
      unset repositoryRoot
    ''
    + "\n"
    + shellHook
    # After the project's hook, which may install dependencies. The subshell keeps
    # that hook's variables.
    + "\n"
    + ''
      (
        if root=$(${pkgs.git}/bin/git rev-parse --show-toplevel 2>/dev/null); then
          ${nodejs}/bin/node ${tools}/outdated-dependencies.mjs "$root"
        fi
      ) || true
    '';
  };
in
{
  inherit
    package
    launcher
    packsInUse
    devShell
    ;
  app = {
    type = "app";
    program = "${launcher}/bin/start-foundry";
    meta.description = "Start the project's Foundry VTT development server";
  };
  formatter = pkgs.nixfmt;
}
// pkgs.lib.optionalAttrs (development != null) {
  inherit devLauncher;
  devApp = {
    type = "app";
    program = "${devLauncher}/bin/start-dev";
    meta.description = "Build and launch the project's Foundry VTT development world and Chromium";
  };
}
