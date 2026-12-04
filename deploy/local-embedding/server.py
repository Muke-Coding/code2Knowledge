"""平台内置嵌入服务：白名单多模型、本机离线权重、按需缓存；不接收Web路径或下载指令。"""
import json
import os
import threading
from pathlib import Path

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from sentence_transformers import SentenceTransformer

# 目录、权重位置只由部署方设置；模型ID和输出维度来自与Java同步的同一源契约。
CATALOG = json.loads(Path(__file__).with_name("models.json").read_text(encoding="utf-8"))
SPECS = {item["id"]: item for item in CATALOG}
MODEL_PATHS = {}
if os.environ.get("C2K_LOCAL_MODELS_DIRECTORY"):
    MODEL_PATHS.update({key: str(Path(os.environ["C2K_LOCAL_MODELS_DIRECTORY"]) / key) for key in SPECS})
if os.environ.get("C2K_LOCAL_MODELS_FILE"):
    configured = json.loads(Path(os.environ["C2K_LOCAL_MODELS_FILE"]).read_text(encoding="utf-8"))
    if not isinstance(configured, dict) or any(key not in SPECS or not isinstance(value, str) for key, value in configured.items()):
        raise RuntimeError("invalid local model paths")
    MODEL_PATHS.update(configured)
# 旧部署的单权重挂载仅作为白名单中的一个安装位置，不改变已保存模型或下载权重。
if os.environ.get("C2K_LOCAL_MODEL_PATH"):
    legacy_name = os.environ.get("C2K_LOCAL_MODEL_NAME", "granite-embedding-97m-multilingual-r2")
    if legacy_name not in SPECS:
        raise RuntimeError("model not registered")
    MODEL_PATHS[legacy_name] = os.environ["C2K_LOCAL_MODEL_PATH"]

MODELS = {}
# 加载与推理共同串行，避免同模型重复加载以及CPU模型内部并发缓存竞争；不持平台数据库锁。
lock = threading.Lock()
app = FastAPI(docs_url=None, redoc_url=None)


class EmbeddingRequest(BaseModel):
    """平台本地协议；model必须来自目录，input_type区分查询和知识文本前缀，正文不记录日志。"""
    # 内置模型稳定ID，不是任意HuggingFace ID或文件目录。
    model: str
    # 待编码业务文本；平台负责按模型真实上下文重新分片。
    input: list[str]
    # query用于检索问题，document用于知识索引；默认保留兼容接口的知识用途。
    input_type: str = "document"


def installed(model_id: str) -> bool:
    """检查白名单权重目录结构；只代表已安装，不把目录存在当作推理验证通过。"""
    path = MODEL_PATHS.get(model_id)
    return bool(path and Path(path).is_dir() and (Path(path) / "modules.json").is_file())


@app.get("/v1/models")
def model_catalog():
    """返回白名单模型安装及进程加载状态；不触发下载、加载，不返回本机路径。"""
    return {"data": [
        {"id": item["id"], "dimensions": item["dimensions"], "installed": installed(item["id"]), "loaded": item["id"] in MODELS}
        for item in CATALOG
    ]}


@app.get("/health")
def health():
    """服务存活与安装列表；已安装不等于模型质量或首次推理已完成。"""
    return {"status": "up", "models": model_catalog()["data"]}


@app.post("/v1/embeddings")
def embeddings(request: EmbeddingRequest):
    """按白名单加载并缓存模型；维度严格校验，拒绝静默截断，模型错误不回显路径或正文。"""
    if request.model not in SPECS or request.input_type not in ("query", "document") or not 1 <= len(request.input) <= 16:
        raise HTTPException(400, "invalid model, input type or batch")
    if not installed(request.model):
        raise HTTPException(503, "model not installed")
    spec = SPECS[request.model]
    with lock:
        try:
            if request.model not in MODELS:
                model = SentenceTransformer(MODEL_PATHS[request.model], local_files_only=True, trust_remote_code=False, device="cpu")
                if model.get_sentence_embedding_dimension() != spec["dimensions"]:
                    raise RuntimeError("model dimension mismatch")
                MODELS[request.model] = model
            model = MODELS[request.model]
            prefix = spec["queryPrefix" if request.input_type == "query" else "documentPrefix"]
            texts = [prefix + text for text in request.input]
            tokens = model.tokenizer(texts, truncation=False, padding=False)["input_ids"]
            if any(len(value) > model.max_seq_length for value in tokens):
                raise HTTPException(413, "input exceeds model context")
            vectors = model.encode(texts, normalize_embeddings=True, show_progress_bar=False)
        except HTTPException:
            raise
        except Exception:
            raise HTTPException(503, "local model unavailable") from None
    return {"object": "list", "model": request.model, "data": [
        {"object": "embedding", "index": index, "embedding": vector.tolist()}
        for index, vector in enumerate(vectors)
    ]}
