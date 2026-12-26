{
  description = "Reusable Foundry VTT system and module development environments";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    backlog-md.url = "github:MrLesk/Backlog.md";
  };

  outputs =
    { self, nixpkgs, backlog-md, ... }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "x86_64-darwin"
        "aarch64-darwin"
      ];
      forAllSystems = nixpkgs.lib.genAttrs systems;
    in
    {
      lib.mkFoundryEnvironment = import ./lib/mk-foundry-environment.nix { inherit nixpkgs; };
      formatter = forAllSystems (system: nixpkgs.legacyPackages.${system}.nixfmt);
      devShells = forAllSystems (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
        in
        {
          default = pkgs.mkShell {
            packages = [
              backlog-md.packages.${system}.default
              pkgs.nil
              pkgs.nixd
              pkgs.nixfmt
              pkgs.gh
            ];
          };
        }
      );
      checks = forAllSystems (
        system:
        import ./tests {
          inherit system;
          inherit (self.lib) mkFoundryEnvironment;
          pkgs = nixpkgs.legacyPackages.${system};
        }
      );
      templates.default = {
        path = ./templates/project;
        description = "Foundry VTT system or module development environment";
      };
    };
}
