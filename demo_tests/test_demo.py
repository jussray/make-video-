import json
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from demo import RenderError, render, parse_frame_rate, publish_pair


@unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'Requires installed ffmpeg/ffprobe')
class RenderFlowTests(unittest.TestCase):
    def test_produces_real_motion_mp4_with_native_and_silent_sources(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)
            moving = root/'real-motion.mp4'
            silent = root/'silent-motion.mp4'
            subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','lavfi','-i','testsrc2=size=640x360:rate=24:duration=1','-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=1','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest',str(moving)],check=True)
            subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','lavfi','-i','testsrc2=size=640x360:rate=24:duration=1','-c:v','libx264','-pix_fmt','yuv420p','-an',str(silent)],check=True)
            output, receipt = root/'joined.mp4', root/'proof.json'
            result=render([moving,silent],output,receipt,width=640,height=360)
            self.assertEqual(result['state'],'VERIFIED_LOCAL_RENDER')
            self.assertGreater(output.stat().st_size,1024)
            self.assertEqual(result['output']['audio_codec'],'aac')
            self.assertEqual(result['output']['decoded_frames'],48)
            self.assertTrue(result['output']['full_decode'])
            self.assertEqual(result['output']['fps'],24)
            self.assertTrue(result['output']['motion_probe']['frame_change_observed'])
            self.assertLess(abs(result['output']['duration_s']-2),0.3)
            self.assertEqual(result['output']['sha256'],json.loads(receipt.read_text())['output']['sha256'])
            self.assertFalse(result['continuity_cookie']['publish_authority'])
            self.assertEqual(moving.read_bytes()[:8], (root/'real-motion.mp4').read_bytes()[:8])
            with self.assertRaises(RenderError):render([moving,silent],output,receipt,width=640,height=360)
            failed_output, failed_receipt = root/'failed.mp4', root/'failed.json'
            real_dumps = json.dumps

            def fail_receipt_serialization(value, *args, **kwargs):
                if isinstance(value, dict) and value.get('state') == 'VERIFIED_LOCAL_RENDER':
                    raise OSError('simulated receipt failure')
                return real_dumps(value, *args, **kwargs)

            with patch('demo.json.dumps', side_effect=fail_receipt_serialization):
                with self.assertRaises(RenderError):
                    render([moving,silent],failed_output,failed_receipt,width=640,height=360)
            self.assertFalse(failed_output.exists())
            self.assertFalse(failed_receipt.exists())


    def test_static_video_is_rejected_and_untrusted_motion_not_certified(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            still = root/'static.mp4'
            subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y',
                            '-f','lavfi','-i','color=c=blue:size=640x360:rate=24:duration=2',
                            '-c:v','libx264','-pix_fmt','yuv420p',str(still)], check=True)
            with self.assertRaisesRegex(RenderError,'appears static'):
                render([still],root/'out.mp4',root/'proof.json',width=640,height=360)
            self.assertFalse((root/'out.mp4').exists())
            self.assertFalse((root/'proof.json').exists())

    def test_rate_parser_rejects_invalid_or_nonpositive_values(self):
        for value in ("24", "24/1", 24):
            self.assertEqual(parse_frame_rate(value), 24)
        for value in ("", "24/0", "24/", "nan", "-24", True):
            with self.assertRaises(RenderError):
                parse_frame_rate(value)

    def test_empty_clip_list_fails_closed(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)
            with self.assertRaises(RenderError):render([],root/'a.mp4',root/'a.json')


class PublishPairTests(unittest.TestCase):
    def test_receipt_collision_leaves_existing_receipt_and_rolls_back_media(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            staged, output, receipt = root/'staged.mp4', root/'final.mp4', root/'proof.json'
            staged.write_bytes(b'complete staged media')
            receipt.write_bytes(b'another writer receipt')
            with self.assertRaises(FileExistsError):
                publish_pair(staged, output, receipt, {'state': 'VERIFIED_LOCAL_RENDER'})
            self.assertEqual(receipt.read_bytes(), b'another writer receipt')
            self.assertEqual(staged.read_bytes(), b'complete staged media')
            self.assertFalse(output.exists())


if __name__ == '__main__':unittest.main()