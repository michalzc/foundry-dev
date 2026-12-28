# The Nix checks. None may depend on the licensed archive, which `requireFile` cannot
# fetch. Checks that run the launchers build a synthetic ZIP instead and swap store
# paths in the generated scripts, dropping their string context (`replace`,
# `replaceDependency`). The others only evaluate: keep the packages they inspect out of
# their derivations.
{
  pkgs,
  system,
  flakeLib,
  backlog-md,
  projectTemplate,
}:
let
  inherit (flakeLib) mkFoundryEnvironment;
  replaceDependency =
    original: replacement: text:
    builtins.replaceStrings [ (builtins.unsafeDiscardStringContext "${original}") ] [ "${replacement}" ]
      (
        builtins.appendContext (builtins.unsafeDiscardStringContext text) (
          builtins.removeAttrs (builtins.getContext text) [
            (builtins.unsafeDiscardStringContext original.drvPath)
            (builtins.unsafeDiscardStringContext original.outPath)
          ]
        )
      );
  developmentCheck =
    packageType: version:
    let
      env = mkFoundryEnvironment {
        inherit system;
        foundry = {
          inherit version;
          sha256 = pkgs.lib.fakeHash;
        };
        development = {
          inherit packageType;
          packageId = "example-package";
          worldId = "example-world";
          worldTitle = "Example Development";
          worldSystem = "example-system";
          outputDirectory = "output with spaces";
          buildCommand = [
            "false"
            "argument with spaces"
          ];
        };
      };
      fakeFoundry = pkgs.writeShellScriptBin "start-foundry" "exit 99";
      configFile = pkgs.writeText "fixture-config.json" (
        builtins.toJSON (
          env.devLauncher.config
          // {
            foundryLauncher = "${fakeFoundry}/bin/start-foundry";
          }
        )
      );
      generated = env.devLauncher.overrideAttrs (old: {
        text = replaceDependency env.launcher fakeFoundry (
          replaceDependency env.devLauncher.configFile configFile old.text
        );
      });
    in
    pkgs.runCommand "start-dev-${packageType}-${version}-integration"
      {
        nativeBuildInputs = [
          generated
          pkgs.git
          pkgs.nodejs_24
        ];
      }
      ''
        mkdir -p "project with spaces/subdir"
        start-dev --help | grep 'Usage: start-dev'
        cd "project with spaces"
        git init -q
        cd subdir
        # Build failure proves root/configuration resolution without starting Foundry.
        if CHROMIUM_BIN=true start-dev > log 2>&1; then exit 1; fi
        grep 'Build failed' log
        if CHROMIUM_BIN=true start-dev --unknown > log 2>&1; then exit 1; fi
        grep 'Unknown argument' log
        if start-dev test > log 2>&1; then exit 1; fi
        grep 'No suites are configured' log
        if start-dev status > log 2>&1; then exit 1; fi
        grep 'start-dev is not running' log
        cd "$TMPDIR"
        if CHROMIUM_BIN=true start-dev > log 2>&1; then exit 1; fi
        grep 'inside the project Git checkout' log
        touch "$out"
      '';
  validConfig = {
    packageType = "module";
    packageId = "example";
    worldId = "example-dev";
    worldTitle = "Example";
    worldSystem = "example-system";
  };
  configured =
    development:
    (mkFoundryEnvironment {
      inherit system development;
      foundry = {
        version = "14.999";
        sha256 = pkgs.lib.fakeHash;
      };
    }).devLauncher.config;
  accepts = development: (builtins.tryEval (builtins.deepSeq (configured development) true)).success;
  check =
    version: layout:
    let
      env = mkFoundryEnvironment {
        inherit system;
        foundry = {
          inherit version;
          sha256 = pkgs.lib.fakeHash;
        };
        nodejsMajor = if pkgs.lib.versions.major version == "13" then 22 else 24;
        shellHook = ''
          export CUSTOM_HOOK=loaded
          repositoryRoot=mine
          eval "''${HOOK_COMMAND:-}"
        '';
      };
      archive = pkgs.runCommand "fixture-${version}.zip" { nativeBuildInputs = [ pkgs.zip ]; } ''
        mkdir -p fixture/${layout}
        echo 'console.log(JSON.stringify(process.argv.slice(2)))' > fixture/${layout}/main.js
        cd fixture
        zip -qr "$out" .
      '';
      fixture = env.package.overrideAttrs { src = archive; };
      # Replace both the store path and its Nix dependency context, so checks
      # never try to build the licensed requireFile archive.
      replace =
        text:
        builtins.replaceStrings [ (builtins.unsafeDiscardStringContext "${env.package}") ] [ "${fixture}" ]
          (
            builtins.appendContext (builtins.unsafeDiscardStringContext text) (
              builtins.removeAttrs (builtins.getContext text) [
                (builtins.unsafeDiscardStringContext env.package.drvPath)
                (builtins.unsafeDiscardStringContext env.package.outPath)
              ]
            )
          );
      launcher = env.launcher.overrideAttrs (old: {
        text = replace old.text;
      });
      hook = pkgs.writeText "shell-hook" (replace env.devShell.shellHook);
    in
    pkgs.runCommand "foundry-${version}-integration"
      {
        nativeBuildInputs = [
          pkgs.git
          pkgs.nodejs_24
          pkgs.yarn
          launcher
          env.packsInUse
        ];
      }
      ''
        export HOME="$TMPDIR/home"
        mkdir -p "$HOME" "project with spaces/subdir"
        cd "project with spaces"
        git init -q
        root="$PWD"
        cd subdir
        source ${hook}
        test "$CUSTOM_HOOK" = loaded
        test "$(readlink "$root/foundryvtt-api")" = "$FOUNDRY_APP_PATH"
        grep -q "Finding things in Foundry's sources" "$root/foundryvtt-api.md"
        test -f "$root/foundry-dev-docs/live-verification.md"
        test -f "$root/foundry-dev-docs/README.md"
        test -f "$root/foundry-dev-docs/examples/verify-build.mjs"
        test -f "$root/foundry-dev-docs/examples/fixture-recovery/fixtures.mjs"
        grep -q "Building packs while a world is open" "$root/foundry-dev-docs/README.md"
        grep -q "Verifying builds in temporary output" "$root/foundry-dev-docs/README.md"
        test ! -e "$root/foundry-dev-docs/agents"
        test ! -e "$root/foundry-dev-docs/adr"
        if declare -F foundryDevLink; then exit 1; fi
        test -f "$FOUNDRY_APP_PATH/main.js"
        mkdir -p "packs dir/weapons"
        foundry-packs-in-use "packs dir"
        exec 9> "packs dir/weapons/LOCK"
        if [[ -d /proc/self/fd ]]; then
          if foundry-packs-in-use "packs dir" 2> log; then exit 1; fi
          grep 'Foundry has weapons open' log
          if foundry-packs-in-use --json "packs dir" > result.json; then exit 1; fi
          # The build sandbox has its own PID namespace, which hides other processes.
          if [[ "$(readlink /proc/self/ns/pid)" = 'pid:[4026531836]' ]]; then
            test "$(cat result.json)" = '{"status":"in-use","packs":["weapons"]}'
          else
            grep '"status":"unavailable"' result.json
          fi
        fi
        exec 9>&-
        foundry-packs-in-use "packs dir"
        start-foundry > args.json
        node -e 'const a=require("./args.json"); if (JSON.stringify(a)!==JSON.stringify(["--port=32000","--dataPath="+process.argv[1]+"/foundryvtt-data","--noupnp"])) process.exit(1)' "$root"
        test -d "$root/foundryvtt-data"
        export FOUNDRY_PORT=32123 FOUNDRY_WORLD="test world" FOUNDRY_DATA_PATH="custom data"
        start-foundry --noupdate > args.json
        node -e 'const a=require("./args.json"); if (JSON.stringify(a)!==JSON.stringify(["--port=32123","--dataPath="+process.cwd()+"/custom data","--noupnp","--world=test world","--noupdate"])) process.exit(1)'
        if FOUNDRY_PORT=65536 start-foundry; then exit 1; fi
        rm "$root/foundryvtt-api"
        mkdir "$root/foundryvtt-api"
        source ${hook}
        test -d "$root/foundryvtt-api"
        test ! -L "$root/foundryvtt-api"
        rm "$root/foundryvtt-api.md"
        echo mine > "$root/foundryvtt-api.md"
        source ${hook}
        test "$(cat "$root/foundryvtt-api.md")" = mine
        rm "$root/foundry-dev-docs"
        mkdir "$root/foundry-dev-docs"
        source ${hook}
        test ! -L "$root/foundry-dev-docs"
        test -z "$(ls -A "$root/foundry-dev-docs")"

        # Real installs, from local archives: the build sandbox has no network.
        enter() {
          (
            cd "$root/subdir"
            source ${hook}
            test "$CUSTOM_HOOK" = loaded
            test "$repositoryRoot" = mine
          ) > "$TMPDIR/entered" 2>&1
        }
        silent() { enter; if grep 'Installed dependencies' "$TMPDIR/entered"; then exit 1; fi; }
        warns() {
          enter
          test "$(grep -c 'Installed dependencies' "$TMPDIR/entered")" = 1
          grep -F "do not match $1. Run: $2" "$TMPDIR/entered"
        }
        npmInstall="npm install --offline --no-audit --no-fund"
        yarnInstall="yarn install --offline"
        cd "$root"
        silent
        for version in 1.0.0 2.0.0; do
          mkdir package
          echo "{\"name\":\"example\",\"version\":\"$version\"}" > package/package.json
          tar czf "example-$version.tgz" package
          rm -r package
        done
        requireExample() {
          echo "{\"name\":\"project\",\"version\":\"1.0.0\",\"license\":\"MIT\",\"dependencies\":{\"example\":\"file:example-$1.tgz\"}}" > package.json
        }
        for manager in npm yarn; do
          if [[ $manager = npm ]]; then
            lock=package-lock.json install=$npmInstall
          else
            lock=yarn.lock install=$yarnInstall
          fi
          requireExample 2.0.0
          $install
          silent
          cp $lock "$TMPDIR/new-lock"
          requireExample 1.0.0
          $install
          silent
          # As if a pull had brought the new lock file.
          requireExample 2.0.0
          cp "$TMPDIR/new-lock" $lock
          warns $lock "$manager install"
          grep '"version":"1.0.0"' node_modules/example/package.json
          rm -r node_modules
          warns $lock "$manager install"
          test ! -e node_modules
          # A failing check does not stop the shell.
          NODE_OPTIONS=--unknown-option silent
          # The project's own hook may install.
          HOOK_COMMAND="(cd '$root' && $install)" silent
          test -e node_modules/example
          rm -r node_modules $lock
        done

        cd "$TMPDIR"
        unset FOUNDRY_DATA_PATH
        if start-foundry; then exit 1; fi
        FOUNDRY_DATA_PATH="$TMPDIR/standalone" start-foundry > /dev/null
        touch "$out"
      '';
  runtimeCheck =
    name: filter: files:
    pkgs.runCommand "start-dev-runtime-${name}-tests"
      {
        nativeBuildInputs = [
          pkgs.nodejs_24
          pkgs.esbuild
        ];
        # Bundling tests are skipped without esbuild; here they must run.
        REQUIRE_ESBUILD = "1";
        # The examples live in docs/, outside the tools path copied for these tests.
        VERIFY_BUILD_EXAMPLE = "${../docs/examples/verify-build.mjs}";
        FIXTURE_RECOVERY_EXAMPLE = "${../docs/examples/fixture-recovery}";
      }
      ''
        # The limit is for each test that sets none of its own. Without a forced exit,
        # what a timed-out test left running would keep Node from ending.
        node --test --test-timeout=120000 --test-force-exit --test-reporter=tap ${filter} ${../tools}/${files} | tee log
        # A filter that matches no test would pass.
        grep -q '^# pass [1-9]' log
        touch "$out"
      '';
  # The template's outputs, with this flake as its foundry-dev input. It targets
  # x86_64-linux whatever system runs the checks, so they are only evaluated.
  # Appending to the path avoids a store copy, which `--no-build` does not make.
  template = (import (projectTemplate.path + "/flake.nix")).outputs {
    foundry-dev.lib = flakeLib;
  };
  # Evaluates a derivation without making a check depend on it, so the licensed
  # archive is never required.
  evaluates = drv: builtins.seq drv.drvPath true;
  # What a package's source asks for, whatever way the archive was declared.
  archiveOf =
    package:
    let
      inherit (package) src;
    in
    {
      inherit (src) name;
      hash = src.outputHash;
    };
  expectedArchive = version: hash: {
    name = "FoundryVTT-${version}.zip";
    inherit hash;
  };
  sessionChecks = pkgs.lib.mapAttrs' (
    name: pattern:
    pkgs.lib.nameValuePair "development-runtime-${name}" (
      runtimeCheck name ''--test-name-pattern="${pattern}"'' "start-dev.test.mjs"
    )
  ) sessions;
  sessions = {
    system-14 = "Foundry 14.368: a session of a system";
    module-14 = "Foundry 14.368: a session of a module";
    system-13 = "Foundry 13.351: a session of a system";
    module-13 = "Foundry 13.351: a session of a module";
    webgl = "a session without WebGL";
  };
in
sessionChecks
// {
  backlog-md =
    pkgs.runCommand "backlog-md-integration"
      {
        nativeBuildInputs = [
          backlog-md
          pkgs.git
        ];
      }
      ''
        export HOME="$TMPDIR/home"
        mkdir -p "$HOME" project
        cd project
        git init -q
        test "$(backlog --version)" = "${backlog-md.version}"
        backlog init example --defaults --no-agent-instructions
        backlog task create "Example task"
        backlog task list --plain | grep 'TASK-1 - Example task'
        touch "$out"
      '';
  development-system = developmentCheck "system" "14.999";
  development-module = developmentCheck "module" "14.999";
  development-system-13 = developmentCheck "system" "13.999";
  development-config =
    assert accepts validConfig;
    assert !(accepts (builtins.removeAttrs validConfig [ "worldSystem" ]));
    assert !(accepts (validConfig // { packageType = "other"; }));
    assert !(accepts (validConfig // { packageId = "../escape"; }));
    assert !(accepts (validConfig // { buildCommand = [ ]; }));
    assert !(accepts (validConfig // { debugPort = 32000; }));
    assert accepts (validConfig // { autoJoin = "Gamemaster"; });
    assert !(accepts (validConfig // { autoJoin = ""; }));
    assert accepts (validConfig // { watchReady.ok = "compiled"; });
    assert !(accepts (validConfig // { watchReady.done = "compiled"; }));
    assert !(accepts (validConfig // { watchReady.error = ""; }));
    assert accepts (validConfig // { watchReady.wait = 3000; });
    assert !(accepts (validConfig // { watchReady.wait = "3000"; }));
    assert !(accepts (validConfig // { watchReady.wait = -1; }));
    assert !(accepts (validConfig // { watchReady.wait = 60001; }));
    assert accepts (validConfig // { browserArgs = [ "--enable-gpu" ]; });
    assert !(accepts (validConfig // { browserArgs = "--enable-gpu"; }));
    assert !(accepts (validConfig // { browserArgs = [ "about:blank" ]; }));
    assert !(accepts (validConfig // { browserArgs = [ "--headless=new" ]; }));
    assert !(accepts (validConfig // { browserArgs = [ "--user-data-dir=/tmp" ]; }));
    assert !(accepts (validConfig // { browserArgs = [ "--remote-debugging-port=1" ]; }));
    assert accepts (validConfig // { test.suites.smoke = "tests/smoke.mjs"; });
    assert accepts (
      validConfig
      // {
        test = {
          suites.smoke = "tests/smoke.mjs";
          default = [ "smoke" ];
          settings = [ "core.diceConfiguration" ];
          role = "player";
          collections = [ "Actor" ];
          allowedErrors = [ "WebGL" ];
          allowedWorlds = [ "example-dev" ];
          timeout = 1000;
        };
      }
    );
    assert
      !(accepts (
        validConfig
        // {
          test = {
            suites.smoke = "a.mjs";
            role = "admin";
          };
        }
      ));
    assert
      !(accepts (
        validConfig
        // {
          test = {
            suites.smoke = "a.mjs";
            collections = "Actor";
          };
        }
      ));
    assert
      !(accepts (
        validConfig
        // {
          test = {
            suites.smoke = "a.mjs";
            allowedErrors = [ "" ];
          };
        }
      ));
    assert (configured (validConfig // { test.suites.smoke = "a.mjs"; })).test.allowedWorlds == null;
    assert
      (configured (
        validConfig
        // {
          test = {
            suites.smoke = "a.mjs";
            allowedWorlds = [ "example-dev" ];
          };
        }
      )).test.allowedWorlds == [ "example-dev" ];
    assert builtins.all
      (
        allowedWorlds:
        !(accepts (
          validConfig
          // {
            test = {
              suites.smoke = "a.mjs";
              inherit allowedWorlds;
            };
          }
        ))
      )
      [
        [ ]
        "example-dev"
        [ "Not a slug" ]
        [ null ]
      ];
    assert !(accepts (validConfig // { test.suites = { }; }));
    assert !(accepts (validConfig // { test.suites."Not a slug" = "a.mjs"; }));
    assert !(accepts (validConfig // { test.suites.smoke = ""; }));
    assert
      !(accepts (
        validConfig
        // {
          test = {
            suites.smoke = "a.mjs";
            default = [ "other" ];
          };
        }
      ));
    assert
      !(accepts (
        validConfig
        // {
          test = {
            suites.smoke = "a.mjs";
            settings = [ "theme" ];
          };
        }
      ));
    assert
      !(accepts (
        validConfig
        // {
          test = {
            suites.smoke = "a.mjs";
            timeout = 0;
          };
        }
      ));
    pkgs.runCommand "start-dev-config-validation" { } "touch $out";
  project-template =
    let
      inherit (template.packages.x86_64-linux.start-dev) config;
    in
    assert config.packageType == "system";
    assert config.packageId == "my-system";
    assert config.worldId == "my-system-dev";
    assert config.worldTitle == "My System Development";
    assert config.port == 30000;
    assert config.debugPort == 9000;
    # The hash the consuming projects pin.
    assert
      archiveOf template.packages.x86_64-linux.foundryvtt
      == expectedArchive "14.371" "sha256-AjqoPT3ACvnbHeIGU9Exf2N/24DPM+8PiIW0DPN5wec=";
    assert builtins.all evaluates (
      builtins.attrValues template.packages.x86_64-linux
      ++ builtins.attrValues template.devShells.x86_64-linux
      ++ [ template.formatter.x86_64-linux ]
    );
    assert builtins.all (app: app.type == "app" && builtins.isString app.program) (
      builtins.attrValues template.apps.x86_64-linux
    );
    pkgs.runCommand "project-template-evaluation" { } "touch $out";
  foundry-archives =
    let
      declared = foundry: archiveOf (mkFoundryEnvironment { inherit system foundry; }).package;
      preset = flakeLib.foundryArchives."14.371";
      otherHash = "sha256-BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA=";
    in
    # Another version and hash in place of the preset's.
    assert
      declared (
        preset
        // {
          version = "14.999";
          sha256 = otherHash;
        }
      ) == expectedArchive "14.999" otherHash;
    # The same version from a ZIP with another hash.
    assert declared (preset // { sha256 = otherHash; }) == expectedArchive "14.371" otherHash;
    # An archive declared without a preset.
    assert
      declared {
        version = "13.351";
        sha256 = otherHash;
      } == expectedArchive "13.351" otherHash;
    pkgs.runCommand "foundry-archives-evaluation" { } "touch $out";
  # The session tests take about 20 seconds each, so each has its own derivation
  # and they build in parallel.
  # This one runs the rest: it skips exactly what they select.
  development-runtime =
    runtimeCheck "other"
      ''--test-skip-pattern="${pkgs.lib.concatStringsSep "|" (builtins.attrValues sessions)}"''
      "*.test.mjs";
  foundry-13 = check "13.999" ".";
  foundry-14 = check "14.999" "resources/app";
}
