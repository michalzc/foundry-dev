{
  description = "Reusable Foundry VTT system and module development environments";

  inputs.nixpkgs.url = "https://channels.nixos.org/nixpkgs-unstable/nixexprs.tar.zst";

  outputs =
    { self, nixpkgs, ... }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
      ];
      forAllSystems = nixpkgs.lib.genAttrs systems;
    in
    {
      lib = {
        mkFoundryEnvironment = import ./lib/mk-foundry-environment.nix { inherit nixpkgs; };
        foundryArchives = import ./lib/foundry-archives.nix;
      };
      packages = forAllSystems (system: {
        backlog-md = nixpkgs.legacyPackages.${system}.callPackage ./nix/backlog-md { };
      });
      formatter = forAllSystems (system: nixpkgs.legacyPackages.${system}.nixfmt);
      devShells = forAllSystems (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
        in
        {
          default = pkgs.mkShell {
            packages = [
              self.packages.${system}.backlog-md
              pkgs.nil
              pkgs.nixd
              pkgs.nixfmt
              pkgs.gh
              pkgs.nodejs_24
              pkgs.esbuild
            ];
          };
        }
      );
      checks = forAllSystems (
        system:
        import ./tests {
          inherit system;
          flakeLib = self.lib;
          inherit (self.packages.${system}) backlog-md;
          pkgs = nixpkgs.legacyPackages.${system};
          projectTemplate = self.templates.default;
        }
      );
      templates.default = {
        path = ./templates/project;
        description = "Foundry VTT system or module development environment";
      };
    };
}
