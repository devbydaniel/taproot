#!/bin/sh
# Prints the Homebrew formula for a released tap.mjs.
# Usage: homebrew-formula.sh <release tag> <version> <sha256 of tap.mjs>
set -eu
cat <<RUBY
# Written by the release workflow of devbydaniel/taproot. Do not edit.
class Taproot < Formula
  desc "Terminal client for the Taproot outliner"
  homepage "https://github.com/devbydaniel/taproot"
  url "https://github.com/devbydaniel/taproot/releases/download/$1/tap.mjs"
  version "$2"
  sha256 "$3"
  license "MIT"

  depends_on "fzf"
  depends_on "node"

  def install
    libexec.install "tap.mjs"
    (bin/"tap").write <<~SH
      #!/bin/sh
      exec "#{Formula["node"].opt_bin}/node" "#{libexec}/tap.mjs" "\$@"
    SH
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/tap --version")
  end
end
RUBY
