{
  description = "ZYYK Verse desktop lyric translation and synchronization editor";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { self, nixpkgs }:
    let
      lib = nixpkgs.lib;
      supportedSystems = [ "x86_64-linux" "aarch64-linux" ];
      forAllSystems = lib.genAttrs supportedSystems;
      pkgsFor = system: import nixpkgs { inherit system; };
      release = builtins.fromJSON (builtins.readFile ./nix/release.json);
      releaseArch = {
        x86_64-linux = "amd64";
        aarch64-linux = "aarch64";
      };

      gstPluginsFor = pkgs: with pkgs.gst_all_1; [
        gstreamer
        gst-plugins-base
        gst-plugins-good
        gst-plugins-bad
      ];

      runtimeLibrariesFor = pkgs:
        (with pkgs; [
          webkitgtk_4_1
          gtk3
          cairo
          gdk-pixbuf
          glib
          glib-networking
          gsettings-desktop-schemas
          hicolor-icon-theme
          dbus
          openssl
          librsvg
          pango
          harfbuzz
          libsoup_3
          stdenv.cc.cc.lib
        ]) ++ gstPluginsFor pkgs;

      packageFor = system:
        let
          pkgs = pkgsFor system;
          arch = releaseArch.${system};
          appimage = pkgs.fetchurl {
            url = "https://github.com/alissonlima086/zyyk-verse/releases/download/v${release.version}/ZYYK.Verse_${release.version}_${arch}.AppImage";
            hash = release.hashes.${system};
          };
          extracted = pkgs.appimageTools.extract {
            pname = "zyyk-verse";
            inherit (release) version;
            src = appimage;
          };
        in pkgs.stdenv.mkDerivation {
          pname = "zyyk-verse";
          inherit (release) version;

          src = extracted;
          dontUnpack = true;
          dontConfigure = true;
          dontBuild = true;

          nativeBuildInputs = with pkgs; [
            autoPatchelfHook
            wrapGAppsHook3
          ];

          buildInputs = runtimeLibrariesFor pkgs;

          installPhase = ''
            runHook preInstall

            install -Dm755 "$src/usr/bin/zyyk-verse" "$out/bin/zyyk-verse"

            install -Dm644 "$src/usr/share/applications/ZYYK Verse.desktop" \
              "$out/share/applications/zyyk-verse.desktop"
            substituteInPlace "$out/share/applications/zyyk-verse.desktop" \
              --replace-quiet "Exec=AppRun" "Exec=zyyk-verse"

            install -Dm644 "$src/usr/share/icons/hicolor/512x512/apps/zyyk-verse.png" \
              "$out/share/icons/hicolor/512x512/apps/zyyk-verse.png"

            if [ -d "$src/usr/share/doc/zyyk-verse" ]; then
              install -Dm644 -t "$out/share/doc/zyyk-verse" "$src/usr/share/doc/zyyk-verse"/*
            fi

            runHook postInstall
          '';

          preFixup = ''
            gappsWrapperArgs+=(
              --set-default WEBKIT_DISABLE_COMPOSITING_MODE 1
              --set-default WEBKIT_DISABLE_DMABUF_RENDERER 1
              --set-default GST_PLUGIN_FEATURE_RANK "vah264dec:NONE,vah265dec:NONE,vavp9dec:NONE,vaav1dec:NONE"
            )
          '';

          meta = {
            description = "Editor desktop de traducao, adaptacao musical e legendagem";
            homepage = "https://github.com/alissonlima086/zyyk-verse";
            license = lib.licenses.gpl3Plus;
            mainProgram = "zyyk-verse";
            platforms = supportedSystems;
          };
        };

      nixosModule = { config, lib, pkgs, ... }:
        let cfg = config.programs.zyyk-verse;
        in {
          options.programs.zyyk-verse = {
            enable = lib.mkEnableOption "ZYYK Verse desktop lyric translation editor";
            package = lib.mkOption {
              type = lib.types.package;
              default = self.packages.${pkgs.stdenv.hostPlatform.system}.default;
              description = "ZYYK Verse package to install system-wide.";
            };
          };

          config = lib.mkIf cfg.enable {
            environment.systemPackages = [ cfg.package ];
          };
        };
    in {
      packages = forAllSystems (system: {
        default = packageFor system;
        zyyk-verse = packageFor system;
      });

      apps = forAllSystems (system: {
        default = {
          type = "app";
          program = "${self.packages.${system}.default}/bin/zyyk-verse";
          meta.description = "Run ZYYK Verse";
        };
      });

      checks = forAllSystems (system:
        let
          pkgs = pkgsFor system;
          evaluated = lib.nixosSystem {
            inherit system;
            modules = [
              nixosModule
              {
                programs.zyyk-verse.enable = true;
                system.stateVersion = "24.11";
              }
            ];
          };
        in {
          package = self.packages.${system}.default;
          nixos-module = pkgs.writeText "zyyk-verse-nixos-module-check"
            "${evaluated.config.programs.zyyk-verse.package}/bin/zyyk-verse";
        });

      nixosModules.default = nixosModule;
      nixosModules.zyyk-verse = nixosModule;

      devShells = forAllSystems (system:
        let
          pkgs = pkgsFor system;
          gstPlugins = gstPluginsFor pkgs;
          libraries = with pkgs; [
            webkitgtk_4_1
            gtk3
            cairo
            gdk-pixbuf
            glib
            dbus
            openssl
            librsvg
            pango
            harfbuzz
            libsoup_3
          ] ++ gstPlugins;
        in {
          default = pkgs.mkShell {
            packages = with pkgs; [
              rustc
              cargo
              rustfmt
              clippy
              rust-analyzer
              nodejs_22
              corepack
              pkg-config
              gobject-introspection
            ] ++ gstPlugins;

            buildInputs = libraries;

            nativeBuildInputs = with pkgs; [
              pkg-config
              gobject-introspection
            ];

            shellHook = ''
              export LD_LIBRARY_PATH="${pkgs.lib.makeLibraryPath libraries}:$LD_LIBRARY_PATH"
              export XDG_DATA_DIRS="${pkgs.gsettings-desktop-schemas}/share/gsettings-schemas/${pkgs.gsettings-desktop-schemas.name}:${pkgs.gtk3}/share/gsettings-schemas/${pkgs.gtk3.name}:$XDG_DATA_DIRS"
              export GST_PLUGIN_SYSTEM_PATH_1_0="${pkgs.lib.makeSearchPathOutput "lib" "lib/gstreamer-1.0" gstPlugins}"
              export WEBKIT_DISABLE_COMPOSITING_MODE=1
              export WEBKIT_DISABLE_DMABUF_RENDERER=1
              export GST_PLUGIN_FEATURE_RANK="vah264dec:NONE,vah265dec:NONE,vavp9dec:NONE,vaav1dec:NONE"

              echo "=== Ambiente de Desenvolvimento — ZYYK Verse ==="
              echo "Rust: $(rustc --version)"
              echo "Cargo: $(cargo --version)"
              echo "Node: $(node --version)"
              echo "================================================"
            '';
          };
        });
    };
}
