#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
: "${JSON_JAR:?org.json 20250107 dosya yolunu JSON_JAR olarak verin}"
mkdir -p build/test
java -m jdk.compiler/com.sun.tools.javac.Main -encoding UTF-8 -classpath "$JSON_JAR" -d build/test src/tr/isletmekontrol/caller/{Policy,Api}.java tests/Contract.java
java -cp "build/test:$JSON_JAR" tr.isletmekontrol.caller.Contract
