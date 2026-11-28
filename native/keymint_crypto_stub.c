/* Build-time stand-in so the injected .so records libcrypto.so as a NEEDED
 * dependency; all BoringSSL symbols resolve from keystore2's real libcrypto at
 * runtime. */
void keylens_crypto_stub(void) {}
