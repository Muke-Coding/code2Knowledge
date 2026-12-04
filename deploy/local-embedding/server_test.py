"""内置嵌入服务的隔离协议验收；合成权重只验证路由、缓存、前缀和维度，不代替真实语义质量。"""
import importlib.util
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from fastapi.testclient import TestClient


class Vector:
    """合成向量包装，模拟第三方数值库的tolist协议。"""
    def __init__(self, dimensions):
        """保存测试输出维度，单位为浮点元素数量。"""
        self.dimensions = dimensions

    def tolist(self):
        """返回有限非零合成向量；不代表任何模型编码能力。"""
        return [0.1] * self.dimensions


class FakeModel:
    """离线模型桩；记录初始化与前缀处理，禁止测试下载真实模型。"""
    calls = []
    texts = []

    def __init__(self, path, **options):
        """记录已授权本机目录及加载选项，维度来自测试目录名。"""
        self.id = Path(path).name
        self.dimensions = 512 if self.id == "bge-small-zh-v1.5" else 384
        self.max_seq_length = 512
        FakeModel.calls.append((self.id, options))

    def get_sentence_embedding_dimension(self):
        """返回当前桩的固定输出维度。"""
        return self.dimensions

    def tokenizer(self, texts, **options):
        """以长度模拟上下文预算；513字符输入应触发拒绝而非静默截断。"""
        return {"input_ids": [[1] * len(value) for value in texts]}

    def encode(self, texts, **options):
        """保留实际编码文本以断言查询与文档前缀。"""
        FakeModel.texts = texts
        return [Vector(self.dimensions) for value in texts]


class LocalModelsTest(unittest.TestCase):
    """覆盖三模型选路、离线缓存、错误和实际上下文边界。"""
    def setUp(self):
        """独立临时目录与模块实例，不改真实服务的模型缓存或配置。"""
        self.root = tempfile.TemporaryDirectory()
        self.env = patch.dict("os.environ", {"C2K_LOCAL_MODELS_DIRECTORY": self.root.name, "C2K_LOCAL_MODEL_PATH": "", "C2K_LOCAL_MODELS_FILE": ""})
        self.env.start()
        spec = importlib.util.spec_from_file_location("test_local_model_server", Path(__file__).with_name("server.py"))
        self.server = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.server)
        for model_id in self.server.SPECS:
            path = Path(self.root.name) / model_id
            path.mkdir()
            (path / "modules.json").write_text("[]")
        FakeModel.calls = []
        self.model_patch = patch.object(self.server, "SentenceTransformer", FakeModel)
        self.model_patch.start()
        self.client = TestClient(self.server.app)

    def tearDown(self):
        """释放HTTP客户端与临时目录，恢复模型加载器和环境。"""
        self.client.close()
        self.model_patch.stop()
        self.env.stop()
        self.root.cleanup()

    def test_models_cache_and_prefixes(self):
        """三种本地模型可独立路由；重复请求只加载一次，查询与文档使用契约前缀。"""
        self.assertEqual(3, len(self.client.get("/v1/models").json()["data"]))
        for model_id, item in self.server.SPECS.items():
            for use in ("query", "document"):
                response = self.client.post("/v1/embeddings", json={"model": model_id, "input": ["业务"], "input_type": use})
                self.assertEqual(200, response.status_code)
                self.assertEqual(item["dimensions"], len(response.json()["data"][0]["embedding"]))
                self.assertEqual(item["queryPrefix" if use == "query" else "documentPrefix"] + "业务", FakeModel.texts[0])
        self.assertEqual(3, len(FakeModel.calls))
        self.assertTrue(all(item[1]["local_files_only"] and not item[1]["trust_remote_code"] for item in FakeModel.calls))
        self.assertTrue(all(item["loaded"] for item in self.client.get("/v1/models").json()["data"]))

    def test_errors_never_load_unknown_or_missing_models(self):
        """任意目录、缺失权重、超长输入与维度不符均显式失败，不返回伪向量。"""
        self.assertEqual(400, self.client.post("/v1/embeddings", json={"model": "/tmp/arbitrary", "input": ["业务"]}).status_code)
        model_id = "bge-small-zh-v1.5"
        (Path(self.root.name) / model_id / "modules.json").unlink()
        self.assertEqual(503, self.client.post("/v1/embeddings", json={"model": model_id, "input": ["业务"]}).status_code)
        self.assertEqual(413, self.client.post("/v1/embeddings", json={"model": "multilingual-e5-small", "input": ["字" * 513]}).status_code)
        self.assertEqual(1, len(FakeModel.calls))
        self.server.MODELS.clear()
        with patch.object(FakeModel, "get_sentence_embedding_dimension", return_value=2):
            self.assertEqual(503, self.client.post("/v1/embeddings", json={"model": "granite-embedding-97m-multilingual-r2", "input": ["业务"]}).status_code)
        self.assertEqual({}, self.server.MODELS)


if __name__ == "__main__":
    unittest.main()
