{
  description = "Foundry VTT project development environment";

  inputs.foundry-dev.url = "github:michalzc/foundry-dev";

  outputs =
    { foundry-dev, ... }:
    let
      system = "x86_64-linux";
      env = foundry-dev.lib.mkFoundryEnvironment {
        inherit system;
        # The version and hash only: add your own licensed archive to the Nix store.
        foundry = foundry-dev.lib.foundryArchives."14.371";
        nodejsMajor = 24;
        # Starting values: choose a port and debugPort pair unique to this project.
        port = 30000;
        development = {
          packageType = "system";
          packageId = "my-system";
          worldId = "my-system-dev";
          worldTitle = "My System Development";
          debugPort = 9000;
        };
      };
    in
    {
      devShells.${system} = {
        default = env.devShell;
        foundry = env.devShell;
      };
      apps.${system} = {
        start-foundry = env.app;
        start-dev = env.devApp;
      };
      packages.${system} = {
        foundryvtt = env.package;
        start-foundry = env.launcher;
        start-dev = env.devLauncher;
      };
      formatter.${system} = env.formatter;
    };
}
