"""Makes quant.json with the real ggml library, so the reader is tested against it and not against itself.

Usage: python make-quant.py path/to/ggml-base.dll   (or libggml-base.so)"""
import base64, ctypes, json, math, os, pathlib, random, struct, sys
lib = pathlib.Path(sys.argv[1]).resolve()
if hasattr(os, "add_dll_directory"): os.add_dll_directory(str(lib.parent))
g = ctypes.CDLL(str(lib))
g.ggml_quantize_chunk.restype = ctypes.c_size_t
g.ggml_quantize_chunk.argtypes = [ctypes.c_int, ctypes.POINTER(ctypes.c_float), ctypes.c_void_p] + [ctypes.c_int64] * 3 + [ctypes.POINTER(ctypes.c_float)]
g.ggml_type_size.restype = ctypes.c_size_t
random.seed(3)
N = 512
src = [random.gauss(0, .05) * (4 if i % 97 == 0 else 1) + math.sin(i / 40) * .02 for i in range(N)]
arr = (ctypes.c_float * N)(*src)
out = {}
for t, name in {1: "fp16", 2: "q4_0", 3: "q4_1", 6: "q5_0", 7: "q5_1", 8: "q8_0", 10: "q2_K", 11: "q3_K", 12: "q4_K", 13: "q5_K", 14: "q6_K", 20: "iq4_nl", 23: "iq4_xs", 30: "bf16", 39: "mxfp4"}.items():
    buf = ctypes.create_string_buffer(N * 4)
    n = g.ggml_quantize_chunk(t, arr, buf, 0, 1, N, None)
    back = (ctypes.c_float * N)()
    f = getattr(g, f"ggml_{name}_to_fp32_row" if name in ("fp16", "bf16") else f"dequantize_row_{name}")
    f.argtypes, f.restype = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int64], None
    f(buf, back, N)
    out[t] = {"packed": base64.b64encode(buf.raw[:n]).decode(), "weights": base64.b64encode(struct.pack(f"<{N}f", *back)).decode()}
(pathlib.Path(__file__).parent / "quant.json").write_text(json.dumps(out, indent=0) + "\n", newline="\n")
print("types", list(out))
