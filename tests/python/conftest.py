import os
import sys

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from fixtures import build_inputs  # noqa: E402


@pytest.fixture(scope="session")
def inputs(tmp_path_factory):
    folder = tmp_path_factory.mktemp("input")
    return build_inputs(str(folder))


@pytest.fixture(scope="session")
def docs(inputs):
    from rgm_extract.pipeline import parse_inputs

    return parse_inputs(inputs, "AU")


@pytest.fixture(scope="session")
def dataset(docs):
    from rgm_extract.build import build_dataset

    return build_dataset(docs, "AU")


@pytest.fixture(scope="session")
def kpis(dataset):
    return {k["key"]: k for k in dataset["kpis"]}
