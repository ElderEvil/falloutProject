"""Run from the repository root with the asset builder's dependencies."""

import unittest

from PIL import Image

from scripts.build_dweller_assets import tint_masked


class OutfitTintTests(unittest.TestCase):
    def test_rejects_mismatched_mask_even_when_numpy_could_broadcast_it(self):
        with self.assertRaisesRegex(ValueError, "mask.*1.*1.*outfit.*2.*1"):
            tint_masked(
                Image.new("RGBA", (2, 1)), Image.new("RGBA", (1, 1)), [1, 0, 0, 1]
            )

    def test_tints_only_masked_pixels_and_preserves_alpha(self):
        outfit = Image.new("RGBA", (2, 1), (100, 80, 60, 128))
        mask = Image.new("RGBA", outfit.size)
        mask.putpixel((0, 0), (0, 0, 0, 255))
        result = tint_masked(outfit, mask, [1, 0.5, 0, 1])
        self.assertEqual(result.getpixel((0, 0)), (100, 40, 0, 128))
        self.assertEqual(result.getpixel((1, 0)), outfit.getpixel((1, 0)))
