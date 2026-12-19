"""
Unit tests for InferenceExecutor module

Tests the thread-safe ML model inference execution system with:
- Proper timeout handling
- Resource cleanup and memory management
- Thread safety for concurrent model access
- Comprehensive error handling and recovery
"""

import pytest
import torch
import time
import threading
from unittest.mock import Mock, patch, MagicMock
from concurrent.futures import TimeoutError as FutureTimeoutError
import numpy as np
from PIL import Image

# Import the module to test
from ml.inference_executor import (
    InferenceExecutor,
    InferenceStatus,
    InferenceError,
    InferenceTimeoutError,
    InferenceResourceError,
    ModelStateError,
    InferenceMetrics,
    get_global_executor
)


class TestInferenceExecutor:
    """Test suite for InferenceExecutor class"""

    @pytest.fixture
    def executor(self):
        """Create a test executor instance.

        `_get_memory_usage` is pinned to 0 for every test here, for the reason
        `test_inference_with_different_devices` gives for pinning it once:
        without CUDA it reads the RSS of the whole pytest process, so the
        proactive 2 GB check trips on what EARLIER tests loaded, not on
        anything these mock models allocate. On a CPU run of the suite on
        2026-12-19 the process was at 1.82 GB here; one more real-model test
        earlier in the session took it to 2.01 GB and failed nine of these
        tests with InferenceResourceError. No test in this class is about the
        memory limit, and a test that is can still patch the reading itself.
        """
        executor = InferenceExecutor(
            max_workers=2,
            default_timeout=5.0,
            memory_limit_gb=2.0
        )
        with patch.object(executor, '_get_memory_usage', return_value=0):
            yield executor

    @pytest.fixture
    def mock_model(self):
        """Create a mock PyTorch model"""
        model = Mock()
        model.eval = Mock(return_value=model)
        model.to = Mock(return_value=model)
        # Mock inference output
        output_tensor = torch.randn(1, 1, 256, 256)
        model.return_value = output_tensor
        return model

    @pytest.fixture
    def sample_input(self):
        """Create sample input tensor"""
        return torch.randn(1, 3, 256, 256)

    def test_initialization(self):
        """Test InferenceExecutor initialization"""
        executor = InferenceExecutor(
            max_workers=4,
            default_timeout=10.0,
            memory_limit_gb=8.0
        )

        # max_workers is stored on the underlying ThreadPoolExecutor
        assert executor.executor._max_workers == 4
        assert executor.default_timeout == 10.0
        # memory is stored as bytes
        assert executor.memory_limit_bytes == int(8.0 * 1024 * 1024 * 1024)
        # ThreadPoolExecutor is stored as executor.executor (no leading _)
        assert executor.executor is not None
        # Active sessions dict
        assert executor._sessions == {}
        # Global lock
        assert executor._global_lock is not None

    def test_successful_inference(self, executor, mock_model, sample_input):
        """Test successful model inference execution"""
        result = executor.execute_inference(
            model=mock_model,
            input_tensor=sample_input,
            model_name="test_model",
            timeout=5.0,
            image_size=(256, 256)
        )
        
        assert result is not None
        assert isinstance(result, torch.Tensor)
        mock_model.assert_called_once_with(sample_input)

    def test_inference_timeout(self, executor, sample_input):
        """Test inference timeout handling"""
        import threading
        
        # Create a model that blocks indefinitely
        slow_model = Mock()
        block_event = threading.Event()
        
        def slow_inference(x):
            # Block until the test has seen the timeout
            block_event.wait()
            return torch.randn(1, 1, 256, 256)

        slow_model.side_effect = slow_inference
        slow_model.eval = Mock(return_value=slow_model)
        slow_model.to = Mock(return_value=slow_model)

        try:
            with pytest.raises(InferenceTimeoutError) as exc_info:
                executor.execute_inference(
                    model=slow_model,
                    input_tensor=sample_input,
                    model_name="slow_model",
                    timeout=0.5,  # Short timeout
                    image_size=(256, 256)
                )
        finally:
            # A timeout abandons the future, not the worker: left blocked, the
            # worker is joined by concurrent.futures at interpreter exit, and
            # pytest hangs after printing its summary (it did, 85 min, 2026-11-05).
            block_event.set()

        error = exc_info.value
        assert error.model_name == "slow_model"
        assert error.timeout == 0.5
        assert error.image_size == (256, 256)

    def test_concurrent_inference(self, executor, mock_model, sample_input):
        """Test concurrent inference requests"""
        results = []
        errors = []
        
        def run_inference(index):
            try:
                result = executor.execute_inference(
                    model=mock_model,
                    input_tensor=sample_input,
                    model_name=f"model_{index}",
                    timeout=5.0,
                    image_size=(256, 256)
                )
                results.append(result)
            except Exception as e:
                errors.append(e)
        
        # Run multiple inferences concurrently
        threads = []
        for i in range(5):
            thread = threading.Thread(target=run_inference, args=(i,))
            threads.append(thread)
            thread.start()
        
        # Wait for all threads to complete
        for thread in threads:
            thread.join()
        
        # Check results
        assert len(errors) == 0
        assert len(results) == 5
        for result in results:
            assert isinstance(result, torch.Tensor)

    def test_memory_monitoring(self, executor, mock_model, sample_input):
        """Test memory monitoring during inference.

        The executor records memory_before/memory_after in InferenceMetrics via
        the inference_context manager when enable_monitoring=True (the default).
        Verify inference still completes successfully with monitoring active.
        """
        # executor was created with enable_monitoring=True (default)
        assert executor.enable_monitoring is True

        result = executor.execute_inference(
            model=mock_model,
            input_tensor=sample_input,
            model_name="test_model",
            timeout=5.0,
            image_size=(256, 256)
        )

        assert result is not None
        assert isinstance(result, torch.Tensor)

    def test_resource_cleanup_after_timeout(self, executor, sample_input):
        """Test resource cleanup after timeout"""
        # Track active sessions before (executor uses _sessions, not _active_inferences)
        initial_count = len(executor._sessions)

        slow_model = Mock()
        slow_model.side_effect = lambda x: time.sleep(2)
        slow_model.eval = Mock(return_value=slow_model)
        slow_model.to = Mock(return_value=slow_model)

        try:
            executor.execute_inference(
                model=slow_model,
                input_tensor=sample_input,
                model_name="slow_model",
                timeout=0.1,
                image_size=(256, 256)
            )
        except InferenceTimeoutError:
            pass

        # Wait a bit for cleanup
        time.sleep(0.5)

        # Check that active sessions are cleaned up
        assert len(executor._sessions) == initial_count

    def test_model_state_error(self, executor, sample_input):
        """Test handling of model state errors"""
        # Create a model that raises an exception
        error_model = Mock()
        error_model.side_effect = RuntimeError("Model error")
        error_model.eval = Mock(return_value=error_model)
        error_model.to = Mock(return_value=error_model)
        
        with pytest.raises(InferenceError) as exc_info:
            executor.execute_inference(
                model=error_model,
                input_tensor=sample_input,
                model_name="error_model",
                timeout=5.0,
                image_size=(256, 256)
            )
        
        assert "Model error" in str(exc_info.value)

    def test_graceful_shutdown(self, executor):
        """Test graceful shutdown of executor"""
        # Start some work
        model = Mock()
        model.return_value = torch.randn(1, 1, 256, 256)
        model.eval = Mock(return_value=model)
        model.to = Mock(return_value=model)
        
        input_tensor = torch.randn(1, 3, 256, 256)
        
        # Run inference
        result = executor.execute_inference(
            model=model,
            input_tensor=input_tensor,
            model_name="test",
            timeout=5.0,
            image_size=(256, 256)
        )
        
        # Shutdown
        executor.shutdown(wait=True)

        # Verify executor is shutdown (ThreadPoolExecutor stored as executor.executor)
        assert executor.executor._shutdown

    def test_get_status(self, executor, mock_model, sample_input):
        """Test getting inference status via get_metrics()"""
        # get_metrics() is the real API (no get_status() method)
        metrics = executor.get_metrics()
        assert metrics["active_sessions"] == 0
        assert metrics["total_inferences"] >= 0

        # Run an inference
        result = executor.execute_inference(
            model=mock_model,
            input_tensor=sample_input,
            model_name="test_model",
            timeout=5.0,
            image_size=(256, 256)
        )

        # Check updated metrics
        metrics = executor.get_metrics()
        assert metrics["total_inferences"] >= 1

    def test_cuda_cleanup(self, executor):
        """Test CUDA memory cleanup via _emergency_memory_cleanup().

        Verify that _emergency_memory_cleanup() runs without raising.
        When CUDA is available the method clears the cache; when it's not
        available it is a graceful no-op.  We avoid patching torch.cuda
        module-level attributes here because that interaction is flaky in
        multi-test sessions (the executor's constructor may have already
        captured a reference to torch.cuda.is_available before the patch).
        Instead, we verify the behaviour directly:
          - on GPU: the method must not raise (cache clearing runs).
          - on CPU: the method must not raise (it's a no-op).
        """
        import torch
        import gc

        # Should complete without raising regardless of GPU availability
        executor._emergency_memory_cleanup()

        if torch.cuda.is_available():
            # The executor should have real CUDA streams created in __init__
            assert len(executor.cuda_streams) > 0, "Expected CUDA streams to exist on GPU machine"

    def test_inference_with_different_devices(self, executor):
        """Test inference with different device configurations"""
        model = Mock()
        model.return_value = torch.randn(1, 1, 256, 256)
        model.eval = Mock(return_value=model)
        model.to = Mock(return_value=model)
        
        input_tensor = torch.randn(1, 3, 256, 256)
        
        # Test with CPU.
        #
        # `_get_memory_usage` is patched alongside `cuda.is_available` on
        # purpose. With CUDA reported absent it falls back to
        # `psutil.Process(os.getpid()).memory_info().rss` -- the RSS of the
        # whole pytest process, not of anything this test allocated. The
        # fixture's limit is 2 GB, and by the time the full suite reaches here
        # the process has loaded torch, several models and a lot of numpy, so
        # the proactive resource check trips and the test fails with
        # InferenceResourceError.
        #
        # It passes in isolation and fails in the suite, which is the signature
        # of order dependence rather than a defect: the assertion is about
        # device handling, and it was accidentally also asserting "this python
        # process is under 2 GB". Pinning the reading keeps it measuring the
        # thing it names.
        with patch(
            'ml.inference_executor.torch.cuda.is_available', return_value=False
        ), patch.object(executor, '_get_memory_usage', return_value=0):
            result = executor.execute_inference(
                model=model,
                input_tensor=input_tensor,
                model_name="cpu_model",
                timeout=5.0,
                image_size=(256, 256)
            )
            assert result is not None

    def test_global_executor_singleton(self):
        """Test that get_global_executor returns singleton"""
        executor1 = get_global_executor()
        executor2 = get_global_executor()
        
        assert executor1 is executor2

    def test_inference_metrics_tracking(self, executor, mock_model, sample_input):
        """Test that inference metrics are properly tracked via get_metrics()"""
        # Record baseline
        before = executor.get_metrics()
        before_total = before["total_inferences"]

        # Run inference
        result = executor.execute_inference(
            model=mock_model,
            input_tensor=sample_input,
            model_name="test_model",
            timeout=5.0,
            image_size=(256, 256)
        )

        # Verify total_inferences incremented
        after = executor.get_metrics()
        assert after["total_inferences"] == before_total + 1
        assert result is not None

    def test_max_workers_limit(self, executor):
        """Test that max_workers limit is respected"""
        # Create a model that takes time
        slow_model = Mock()
        
        def slow_inference(x):
            time.sleep(0.5)
            return torch.randn(1, 1, 256, 256)
        
        slow_model.side_effect = slow_inference
        slow_model.eval = Mock(return_value=slow_model)
        slow_model.to = Mock(return_value=slow_model)
        
        input_tensor = torch.randn(1, 3, 256, 256)
        
        # Submit more tasks than max_workers
        futures = []
        for i in range(5):  # More than max_workers=2
            thread = threading.Thread(
                target=lambda i=i: executor.execute_inference(
                    model=slow_model,
                    input_tensor=input_tensor,
                    model_name=f"model_{i}",
                    timeout=2.0,
                    image_size=(256, 256)
                )
            )
            thread.start()
            futures.append(thread)
        
        # All should complete eventually
        for thread in futures:
            thread.join(timeout=3.0)

    def test_invalid_input_handling(self, executor, mock_model):
        """Test handling of invalid inputs.

        InferenceExecutor is a pass-through — it does not validate tensor shapes.
        Input validation is the responsibility of the caller (model_loader / routes).
        When the underlying model raises a RuntimeError the executor wraps it in
        InferenceError; when the model silently accepts bad input (e.g. Mock) the
        executor succeeds.  Verify the RuntimeError-wrapping path here.
        """
        error_model = Mock()
        error_model.eval = Mock(return_value=error_model)
        error_model.side_effect = RuntimeError("bad input shape")

        with pytest.raises(InferenceError) as exc_info:
            executor.execute_inference(
                model=error_model,
                input_tensor=torch.randn(256, 256),  # wrong dims
                model_name="test_model",
                timeout=5.0,
                image_size=(256, 256)
            )

        assert "bad input shape" in str(exc_info.value)


class TestInferenceIntegration:
    """Integration tests for InferenceExecutor with model_loader"""
    
    @pytest.fixture
    def sample_image(self):
        """Create a sample PIL image"""
        return Image.new('RGB', (256, 256), color='red')
    
    @patch('ml.inference_executor.get_global_executor')
    def test_integration_with_model_loader(self, mock_get_executor, sample_image):
        """Test integration with model_loader.py predict method"""
        # Mock the executor
        mock_executor = Mock()
        mock_get_executor.return_value = mock_executor
        
        # Mock successful inference
        mock_output = torch.randn(1, 1, 256, 256)
        mock_executor.execute_inference.return_value = mock_output
        
        # This would be called from model_loader.predict()
        result = mock_executor.execute_inference(
            model=Mock(),
            input_tensor=torch.randn(1, 3, 256, 256),
            model_name="hrnet",
            timeout=60.0,
            image_size=(256, 256)
        )
        
        assert result is not None
        assert result.shape == (1, 1, 256, 256)
    
    def test_timeout_error_propagation(self):
        """Test that timeout errors are properly propagated"""
        executor = InferenceExecutor(max_workers=1, default_timeout=0.1)
        
        # Create a slow model
        slow_model = Mock()
        slow_model.side_effect = lambda x: time.sleep(1)
        slow_model.eval = Mock(return_value=slow_model)
        slow_model.to = Mock(return_value=slow_model)
        
        with pytest.raises(InferenceTimeoutError) as exc_info:
            executor.execute_inference(
                model=slow_model,
                input_tensor=torch.randn(1, 3, 256, 256),
                model_name="slow_model",
                timeout=0.1,
                image_size=(512, 512)
            )
        
        error = exc_info.value
        assert "slow_model" in str(error)
        assert "0.1" in str(error)
        assert "512" in str(error)


if __name__ == "__main__":
    pytest.main([__file__, "-v"])