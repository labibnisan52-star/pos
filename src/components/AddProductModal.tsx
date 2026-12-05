"use client";

import React, { useState, useEffect, useRef } from "react";
import {
  X,
  Trash2,
  Sparkles,
  Check,
  Loader2,
  Layers,
  Plus,
  Printer,
  Camera,
  ChevronDown,
  ChevronRight,
  ImageIcon,
} from "lucide-react";
import Barcode from "react-barcode";
import { useReactToPrint } from "react-to-print";
import { createClient } from "@/utils/supabase/client";
import {
  calculateLineTotal,
  parseNumericInput,
  roundMoney,
} from "@/lib/calculations";
import { MAX_IMAGES_PER_PRODUCT } from "@/lib/visual-search/constants";
import { replaceProductEmbeddings } from "@/lib/visual-search/generate";
import { loadStoreSettings } from "@/components/ReceiptModal";
import { useTranslation } from "@/lib/i18n";

const LOCALE = "en" as const;

interface AddProductModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  productToEdit?: any;
}

interface VariantFormRow {
  image_url: string;
  variant_name: string;
  variant_value: string;
  sku: string;
  price: string;
  stock_multiplier?: number;
  /** Per-variant stock ("" = not tracked) */
  stock?: string;
}

interface OptionGroup {
  name: string;
  options: string[];
  selected: string[];
}

const DEFAULT_OPTION_GROUPS: OptionGroup[] = [
  { name: "Size", options: ["S", "M", "L", "XL", "XXL", "39", "40", "41", "42", "43", "44", "45"], selected: [] },
  { name: "Colour", options: ["Black", "White", "Blue", "Red", "Brown", "Grey"], selected: [] },
];

const cloneGroups = () => DEFAULT_OPTION_GROUPS.map((g) => ({ ...g, options: [...g.options], selected: [] as string[] }));

const DEFAULT_CATEGORIES = [
  "Home Goods",
  "Electronics",
  "Personal Care",
  "Apparel",
  "Stationery",
  "Footwear",
  "Accessories",
];

const DEFAULT_UNITS = [
  "Piece",
  "Kg",
  "Box",
  "Dozen",
  "Liter",
  "Pack",
  "Pair",
  "Set",
];

function randomBarcode() {
  return Math.floor(10000000 + Math.random() * 90000000).toString();
}

export default function AddProductModal({
  isOpen,
  onClose,
  onSuccess,
  productToEdit,
}: AddProductModalProps) {
  const supabase = createClient();
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  // Step 1: Basic Product Information
  const [name, setName] = useState("");
  const [barcode, setBarcode] = useState("");
  const [category, setCategory] = useState("Home Goods");
  const [categories, setCategories] =
    useState<string[]>(DEFAULT_CATEGORIES);
  const [productType, setProductType] = useState("Single Product");
  const [unit, setUnit] = useState("Piece");
  const [units, setUnits] = useState<string[]>(DEFAULT_UNITS);
  const [brand, setBrand] = useState("");
  const [description, setDescription] = useState("");

  // Image Upload & Nano Banana AI (plus up to 3 Visual Search reference angles)
  const [imageUrl, setImageUrl] = useState("");
  const [extraImageUrls, setExtraImageUrls] = useState<string[]>([]);
  const [uploadingExtraImage, setUploadingExtraImage] = useState(false);
  const imageBlobsRef = useRef<Map<string, Blob>>(new Map());
  const [uploadingImage, setUploadingImage] = useState(false);
  const [aiProcessing, setAiProcessing] = useState(false);
  const [useAI, setUseAI] = useState(true);
  const [analyzingImage, setAnalyzingImage] = useState(false);
  const [imageEnhanced, setImageEnhanced] = useState(false);
  const [aiStatusText, setAiStatusText] = useState("");

  // Step 2: Variants & Options
  const [variants, setVariants] = useState<VariantFormRow[]>([]);
  const [optionGroups, setOptionGroups] = useState<OptionGroup[]>(cloneGroups);
  const [comboEdits, setComboEdits] = useState<Record<string, { price?: string; stock?: string }>>({});
  const [removedCombos, setRemovedCombos] = useState<string[]>([]);
  const [showMore, setShowMore] = useState(false);

  // Step 3: Pricing & Landed Cost
  const [bankRate, setBankRate] = useState<string>("17.0");
  const [costCurrency, setCostCurrency] = useState<"CNY" | "BDT">("BDT");
  const [costCNY, setCostCNY] = useState<string>("");
  const [directCostBDT, setDirectCostBDT] = useState<string>("");
  const [shippingBDT, setShippingBDT] = useState<string>("");
  const [sellingPriceBDT, setSellingPriceBDT] = useState<string>("");
  const [targetMargin, setTargetMargin] = useState<string>("");

  // Step 4: Stock, Supplier, Warranty & Funding
  const [stock, setStock] = useState<string>("");
  const [supplierName, setSupplierName] = useState("");
  const [purchasePaymentMethod, setPurchasePaymentMethod] = useState<
    "Cash" | "Card" | "Mobile Banking"
  >("Cash");
  const [hasWarranty, setHasWarranty] = useState(false);
  const [warranty, setWarranty] = useState("");
  const [fundingSource, setFundingSource] = useState<"Me" | "Investor">("Me");
  const [investorId, setInvestorId] = useState("");
  const [investors, setInvestors] = useState<{ id: string; name: string }[]>(
    []
  );

  // Barcode Printing Ref
  const barcodePrintRef = useRef<HTMLDivElement>(null);
  const handlePrintBarcode = useReactToPrint({
    contentRef: barcodePrintRef,
    documentTitle: `${name || "Product"}-Barcode`,
  });

  // Derived Calculations
  const numericBankRate = parseNumericInput(bankRate).value;
  const numericCostCNY = parseNumericInput(costCNY).value;
  const numericDirectCostBDT = parseNumericInput(directCostBDT).value;
  const numericShippingBDT = parseNumericInput(shippingBDT).value;
  const numericSellingPriceBDT = parseNumericInput(sellingPriceBDT).value;

  const costBDT =
    costCurrency === "CNY"
      ? roundMoney(numericCostCNY * numericBankRate)
      : roundMoney(numericDirectCostBDT);
  const trueLandedCost = roundMoney(costBDT + numericShippingBDT);
  const expectedProfit = roundMoney(numericSellingPriceBDT - trueLandedCost);
  const profitMargin =
    trueLandedCost > 0 ? (expectedProfit / trueLandedCost) * 100 : 0;

  const { t } = useTranslation(LOCALE);

  // ── Variants: chip selections → one row per combination ──────────────────
  const variantsOn = productType === "Variable Product";
  const activeGroups = optionGroups.filter((g) => g.selected.length > 0);
  const combos: { key: string; name: string; value: string }[] =
    activeGroups.length === 0
      ? []
      : activeGroups
          .reduce<string[][]>((acc, g) => acc.flatMap((prefix) => g.selected.map((v) => [...prefix, v])), [[]])
          .map((vals) => ({
            key: vals.join(" · "),
            name: activeGroups.map((g) => g.name).join(" · "),
            value: vals.join(" · "),
          }));
  const existingLabels = new Set(variants.map((v) => v.variant_value.trim().toLowerCase()));
  const variantRows: {
    key: string;
    kind: "existing" | "combo";
    idx: number;
    name: string;
    value: string;
    price: string;
    stock: string;
    sku: string;
    image_url: string;
    multiplier: number;
  }[] = [
    ...variants.map((v, idx) => ({
      key: `x-${idx}`,
      kind: "existing" as const,
      idx,
      name: v.variant_name,
      value: v.variant_value,
      price: v.price,
      stock: v.stock ?? "",
      sku: v.sku,
      image_url: v.image_url,
      multiplier: v.stock_multiplier || 1,
    })),
    ...combos
      .filter((c) => !removedCombos.includes(c.key) && !existingLabels.has(c.key.toLowerCase()))
      .map((c, i) => ({
        key: c.key,
        kind: "combo" as const,
        idx: i,
        name: c.name,
        value: c.value,
        price: comboEdits[c.key]?.price ?? "",
        stock: comboEdits[c.key]?.stock ?? "",
        sku: `${barcode || "SKU"}-${variants.length + i + 1}`,
        image_url: "",
        multiplier: 1,
      })),
  ];
  const variantRowsActive = variantsOn && variantRows.length > 0;
  const anyVariantStock = variantRows.some((r) => r.stock.trim() !== "");
  const variantStockTotal = variantRows.reduce(
    (sum, r) => sum + Math.max(0, Math.floor(parseNumericInput(r.stock).value)),
    0
  );

  const setRowField = (row: (typeof variantRows)[number], field: "price" | "stock", value: string) => {
    if (row.kind === "existing") {
      setVariants((prev) => prev.map((v, i) => (i === row.idx ? { ...v, [field]: value } : v)));
    } else {
      setComboEdits((prev) => ({ ...prev, [row.key]: { ...prev[row.key], [field]: value } }));
    }
  };
  const removeRow = (row: (typeof variantRows)[number]) => {
    if (row.kind === "existing") setVariants((prev) => prev.filter((_, i) => i !== row.idx));
    else setRemovedCombos((prev) => [...prev, row.key]);
  };
  const toggleOption = (gi: number, opt: string) => {
    setOptionGroups((prev) =>
      prev.map((g, i) =>
        i !== gi ? g : { ...g, selected: g.selected.includes(opt) ? g.selected.filter((x) => x !== opt) : [...g.selected, opt] }
      )
    );
    setRemovedCombos([]);
  };
  const addOption = (gi: number, raw: string) => {
    const opt = raw.trim();
    if (!opt) return;
    setOptionGroups((prev) =>
      prev.map((g, i) =>
        i !== gi
          ? g
          : {
              ...g,
              options: g.options.some((o) => o.toLowerCase() === opt.toLowerCase()) ? g.options : [...g.options, opt],
              selected: g.selected.includes(opt) ? g.selected : [...g.selected, opt],
            }
      )
    );
  };
  const addGroup = (raw: string) => {
    const name = raw.trim();
    if (!name || optionGroups.some((g) => g.name.toLowerCase() === name.toLowerCase())) return;
    setOptionGroups((prev) => [...prev, { name, options: [], selected: [] }]);
  };

  // Auto-calculate selling price when target margin changes
  useEffect(() => {
    const parsedMargin = parseNumericInput(targetMargin);
    if (!parsedMargin.isEmpty && parsedMargin.isValid && trueLandedCost > 0) {
      const newPrice = Math.round(
        trueLandedCost * (1 + parsedMargin.value / 100)
      );
      setSellingPriceBDT(String(newPrice));
    }
  }, [targetMargin, trueLandedCost]);

  // Prevent scroll wheel from changing number inputs
  useEffect(() => {
    if (!isOpen) return;
    const handleWheel = (e: WheelEvent) => {
      if (
        document.activeElement &&
        document.activeElement.tagName === "INPUT" &&
        (document.activeElement as HTMLInputElement).type === "number"
      ) {
        e.preventDefault();
      }
    };
    window.addEventListener("wheel", handleWheel, { passive: false });
    return () => window.removeEventListener("wheel", handleWheel);
  }, [isOpen]);

  // Reset or populate form when modal opens
  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg("");
    setOptionGroups(cloneGroups());
    setComboEdits({});
    setRemovedCombos([]);
    setShowMore(false);

    const fetchInitialData = async () => {
      // 1. Fetch investors
      const { data: invData } = await supabase
        .from("investors")
        .select("id, name")
        .order("name");
      if (invData) setInvestors(invData);

      // 2. Fetch all existing categories from products table to enrich dropdown
      const { data: prodCats } = await supabase
        .from("products")
        .select("category")
        .not("category", "is", null);
      if (prodCats && prodCats.length > 0) {
        const unique = Array.from(
          new Set(prodCats.map((p: any) => p.category).filter(Boolean))
        ) as string[];
        setCategories((prev) => Array.from(new Set([...prev, ...unique])));
      }
    };
    fetchInitialData();

    if (productToEdit) {
      setName(productToEdit.name || "");
      setBarcode(productToEdit.barcode || "");
      const editCategory = productToEdit.category || "Home Goods";
      setCategory(editCategory);
      setCategories((prev) =>
        editCategory && !prev.includes(editCategory)
          ? [...prev, editCategory]
          : prev
      );
      setStock(
        productToEdit.stock !== undefined ? String(productToEdit.stock) : ""
      );
      setSupplierName("");
      setPurchasePaymentMethod("Cash");
      setCostCurrency("BDT");
      setCostCNY("");
      setDirectCostBDT(
        productToEdit.cost_price !== undefined
          ? String(productToEdit.cost_price)
          : ""
      );
      setShippingBDT("");
      setSellingPriceBDT(
        productToEdit.price !== undefined ? String(productToEdit.price) : ""
      );
      setTargetMargin("");
      setErrorMsg("");
      setImageUrl(productToEdit.image_url || "");
      setExtraImageUrls([]);
      imageBlobsRef.current.clear();
      setProductType(productToEdit.product_type || "Single Product");
      const editUnit = productToEdit.unit || "Piece";
      setUnit(editUnit);
      setUnits((prev) =>
        editUnit && !prev.includes(editUnit) ? [...prev, editUnit] : prev
      );
      setBrand(productToEdit.brand || "");
      setDescription(productToEdit.description || "");
      setHasWarranty(!!productToEdit.warranty);
      setWarranty(productToEdit.warranty || "");
      setFundingSource(productToEdit.funding_source || "Me");
      setInvestorId(productToEdit.investor_id || "");

      // Load existing variants & extra visual search images if editing
      if (productToEdit.id) {
        supabase
          .from("product_embeddings")
          .select("source_image_url")
          .eq("product_id", productToEdit.id)
          .then(({ data: embRows }) => {
            if (!embRows) return;
            const extras = Array.from(
              new Set(
                embRows
                  .map((r: { source_image_url: string | null }) => r.source_image_url)
                  .filter(
                    (u): u is string =>
                      Boolean(u) && u !== (productToEdit.image_url || "")
                  )
              )
            ).slice(0, MAX_IMAGES_PER_PRODUCT - 1);
            setExtraImageUrls(extras);
          });

        supabase
          .from("product_variants")
          .select("*")
          .eq("product_id", productToEdit.id)
          .order("created_at", { ascending: true })
          .then(({ data: existingVariants }) => {
            if (existingVariants && existingVariants.length > 0) {
              setVariants(
                existingVariants.map((v: any) => ({
                  image_url: v.image_url || "",
                  variant_name: v.variant_name || "Option",
                  variant_value: v.variant_value || "",
                  sku: v.sku || "",
                  price:
                    v.price !== null && v.price !== undefined
                      ? String(v.price)
                      : "",
                  stock_multiplier: v.stock_multiplier || 1,
                  stock: v.stock !== null && v.stock !== undefined ? String(v.stock) : "",
                }))
              );
              setProductType("Variable Product");
            } else {
              setVariants([]);
            }
          });
      } else {
        setVariants([]);
      }
    } else {
      setName("");
      setBarcode(randomBarcode());
      setCategory("Home Goods");
      setStock("");
      setSupplierName("");
      setPurchasePaymentMethod("Cash");
      setCostCurrency("BDT");
      setCostCNY("");
      setDirectCostBDT("");
      setShippingBDT("");
      setSellingPriceBDT("");
      setTargetMargin("");
      setErrorMsg("");
      setImageUrl("");
      setExtraImageUrls([]);
      imageBlobsRef.current.clear();
      setImageEnhanced(false);
      setBankRate("17.0");
      setProductType("Single Product");
      setUnit("Piece");
      setBrand("");
      setDescription("");
      setHasWarranty(false);
      setWarranty("");
      setFundingSource("Me");
      setInvestorId("");
      setVariants([]);
    }
  }, [isOpen, productToEdit, supabase]);

  // AI Auto-Fill details with Gemini
  const handleAnalyzeImage = async () => {
    if (!imageUrl) return;
    try {
      setAnalyzingImage(true);
      setErrorMsg("");
      const response = await fetch(imageUrl);
      const blob = await response.blob();
      const reader = new FileReader();

      reader.readAsDataURL(blob);
      reader.onloadend = async () => {
        const base64data = reader.result;
        try {
          const res = await fetch("/api/analyze-image", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ imageBase64: base64data }),
          });
          if (!res.ok) {
            const errData = await res.json();
            throw new Error(errData.error || "Failed to analyze image");
          }
          const data = await res.json();
          if (data.name) setName(data.name);
          if (data.category) {
            const catName = data.category;
            setCategories((prev) =>
              prev.includes(catName) ? prev : [...prev, catName]
            );
            setCategory(catName);
          }
          if (data.brand) setBrand(data.brand);
          if (data.description) setDescription(data.description);
        } catch (error: any) {
          setErrorMsg(error.message || "Failed to analyze image with AI.");
        } finally {
          setAnalyzingImage(false);
        }
      };
    } catch {
      setErrorMsg("Failed to prepare image for AI analysis.");
      setAnalyzingImage(false);
    }
  };

  // Studio e-commerce composite
  const renderStudioProductImage = async (
    imageSource: Blob | string
  ): Promise<Blob> => {
    return new Promise((resolve) => {
      const img = new Image();
      const objectUrl =
        typeof imageSource === "string"
          ? imageSource
          : URL.createObjectURL(imageSource);

      img.crossOrigin = "anonymous";
      img.onload = () => {
        try {
          const canvas = document.createElement("canvas");
          const size = 1000;
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext("2d");

          if (!ctx) {
            resolve(
              imageSource instanceof Blob
                ? imageSource
                : fetch(objectUrl).then((r) => r.blob())
            );
            return;
          }

          // 1. Pure crisp white background
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, size, size);

          // 2. Center and scale product with 12% margin
          const maxDim = size * 0.8;
          const scale = Math.min(maxDim / img.width, maxDim / img.height);
          const drawW = img.width * scale;
          const drawH = img.height * scale;
          const drawX = (size - drawW) / 2;
          const drawY = (size - drawH) / 2;

          // 3. Subtle ambient contact shadow under product
          const shadowY = drawY + drawH * 0.96;
          const shadowRadiusX = drawW * 0.38;
          const shadowRadiusY = drawH * 0.05;
          const shadowGrad = ctx.createRadialGradient(
            size / 2,
            shadowY,
            shadowRadiusY * 0.3,
            size / 2,
            shadowY,
            shadowRadiusX
          );
          shadowGrad.addColorStop(0, "rgba(0, 0, 0, 0.15)");
          shadowGrad.addColorStop(0.5, "rgba(0, 0, 0, 0.04)");
          shadowGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
          ctx.fillStyle = shadowGrad;
          ctx.beginPath();
          ctx.ellipse(
            size / 2,
            shadowY,
            shadowRadiusX,
            shadowRadiusY,
            0,
            0,
            Math.PI * 2
          );
          ctx.fill();

          // 4. Draw product
          ctx.drawImage(img, drawX, drawY, drawW, drawH);

          canvas.toBlob(
            (blob) => {
              if (typeof imageSource !== "string") URL.revokeObjectURL(objectUrl);
              resolve(
                blob || (imageSource instanceof Blob ? imageSource : new Blob())
              );
            },
            "image/jpeg",
            0.93
          );
        } catch {
          if (typeof imageSource !== "string") URL.revokeObjectURL(objectUrl);
          resolve(
            imageSource instanceof Blob
              ? imageSource
              : fetch(objectUrl).then((r) => r.blob())
          );
        }
      };

      img.onerror = () => {
        if (typeof imageSource !== "string") URL.revokeObjectURL(objectUrl);
        resolve(imageSource instanceof Blob ? imageSource : new Blob());
      };

      img.src = objectUrl;
    });
  };

  // Upload & Enhance Image
  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) void handleImageFile(file);
  };

  const handleImageFile = async (file: File) => {
    try {
      setUploadingImage(true);
      setErrorMsg("");
      setImageEnhanced(false);
      setAiStatusText("");

      let finalBlob: Blob = file;

      if (useAI) {
        setAiProcessing(true);
        setAiStatusText("Nano Banana AI: Enhancing product photo...");

        let enhancedSuccessfully = false;

        // Step 1: Call Nano Banana API via server route
        try {
          const storeSettings = loadStoreSettings();
          const formData = new FormData();
          formData.append("image", file);

          const aiResponse = await fetch("/api/enhance-image", {
            method: "POST",
            headers: {
              ...(storeSettings.nanoBananaApiKey
                ? { "x-nanobanana-key": storeSettings.nanoBananaApiKey }
                : {}),
            },
            body: formData,
          });

          if (aiResponse.ok) {
            const contentType = aiResponse.headers.get("content-type") || "";
            if (contentType.includes("image/")) {
              const returnedBlob = await aiResponse.blob();
              finalBlob = await renderStudioProductImage(returnedBlob);
              enhancedSuccessfully = true;
            }
          }
        } catch (apiErr) {
          console.warn("Nano Banana API error:", apiErr);
        }

        // Step 2: Local AI Background Removal Fallback
        if (!enhancedSuccessfully) {
          setAiStatusText(
            "Nano Banana AI: Removing background & studio lighting..."
          );
          try {
            const { removeBackground } = await import(
              "@imgly/background-removal"
            );
            const cutoutBlob = await removeBackground(file);
            finalBlob = await renderStudioProductImage(cutoutBlob);
            enhancedSuccessfully = true;
          } catch (localErr) {
            console.warn("Local background removal fallback:", localErr);
            finalBlob = await renderStudioProductImage(file);
            enhancedSuccessfully = true;
          }
        }

        setImageEnhanced(enhancedSuccessfully);
      }

      setAiStatusText("Saving product image...");

      const cleanFile = new File([finalBlob], "product-image.jpg", {
        type: "image/jpeg",
      });

      const fileName = `${Math.random().toString(36).substring(7)}.jpg`;
      const { error: uploadError } = await supabase.storage
        .from("product_images")
        .upload(fileName, cleanFile, {
          contentType: "image/jpeg",
          upsert: false,
        });

      if (!uploadError) {
        const { data } = supabase.storage
          .from("product_images")
          .getPublicUrl(fileName);
        imageBlobsRef.current.set(data.publicUrl, cleanFile);
        setImageUrl(data.publicUrl);
      } else {
        const reader = new FileReader();
        reader.onloadend = () => {
          if (reader.result) setImageUrl(reader.result as string);
        };
        reader.readAsDataURL(cleanFile);
      }
    } catch (error: any) {
      console.error("Image upload error:", error);
      setErrorMsg(error.message || "Failed to process image.");
    } finally {
      setUploadingImage(false);
      setAiProcessing(false);
      setAiStatusText("");
    }
  };

  // Upload extra reference angles (up to 3 total images per product)
  const handleExtraImageUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg("Extra product image must be under 5 MB.");
      return;
    }
    const maxExtras = imageUrl
      ? MAX_IMAGES_PER_PRODUCT - 1
      : MAX_IMAGES_PER_PRODUCT;
    if (extraImageUrls.length >= maxExtras) return;

    setUploadingExtraImage(true);
    setErrorMsg("");
    try {
      const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
      const fileName = `angle-${Math.random().toString(36).substring(7)}.${ext}`;
      const { error: uploadError } = await supabase.storage
        .from("product_images")
        .upload(fileName, file, {
          contentType: file.type || "image/jpeg",
          upsert: false,
        });
      if (uploadError) throw uploadError;
      const { data } = supabase.storage
        .from("product_images")
        .getPublicUrl(fileName);
      imageBlobsRef.current.set(data.publicUrl, file);
      if (!imageUrl) {
        setImageUrl(data.publicUrl);
      } else {
        setExtraImageUrls((prev) => [...prev, data.publicUrl]);
      }
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to upload extra image."
      );
    } finally {
      setUploadingExtraImage(false);
    }
  };

  // Final Submit
  const handleSubmit = async (addAnother = false) => {
    const parsedPrice = parseNumericInput(sellingPriceBDT);
    if (
      !name.trim() ||
      parsedPrice.isEmpty ||
      !parsedPrice.isValid ||
      parsedPrice.value < 0
    ) {
      setErrorMsg(t("ap.errRequired"));
      return;
    }

    const typedStock = Math.max(0, Math.floor(parseNumericInput(stock).value));
    const parsedStock = variantRowsActive
      ? anyVariantStock
        ? variantStockTotal
        : productToEdit
          ? typedStock
          : 0
      : typedStock;
    setLoading(true);
    setErrorMsg("");

    const finalBarcode = barcode.trim()
      ? barcode.trim().length < 8
        ? barcode.trim().padStart(8, "0")
        : barcode.trim()
      : randomBarcode();

    const payload = {
      name: name.trim(),
      barcode: finalBarcode,
      category,
      stock: parsedStock,
      price: roundMoney(parsedPrice.value),
      cost_price: roundMoney(trueLandedCost),
      image_color: "bg-gray-100",
      image_url: imageUrl || null,
      unit,
      product_type: productType,
      brand: brand.trim() || null,
      description: description.trim() || null,
      warranty: hasWarranty && warranty.trim() ? warranty.trim() : null,
      funding_source: fundingSource,
      investor_id: fundingSource === "Investor" ? investorId || null : null,
    };

    let productData = null;

    if (productToEdit) {
      const { data, error } = await supabase
        .from("products")
        .update(payload)
        .eq("id", productToEdit.id)
        .select()
        .single();
      if (error) {
        setErrorMsg(error.message);
        setLoading(false);
        return;
      }
      productData = data;
    } else {
      const { data, error } = await supabase
        .from("products")
        .insert([payload])
        .select()
        .single();
      if (error) {
        setErrorMsg(error.message);
        setLoading(false);
        return;
      }
      productData = data;
    }

    // Sync Variants
    if (productData?.id) {
      if (productToEdit) {
        await supabase
          .from("product_variants")
          .delete()
          .eq("product_id", productData.id);
      }

      const validVariants: VariantFormRow[] = variantRowsActive
        ? variantRows.map((r) => ({
            image_url: r.image_url,
            variant_name: r.name,
            variant_value: r.value,
            sku: r.sku,
            price: r.price,
            stock_multiplier: r.multiplier,
            stock: r.stock,
          }))
        : [];

      if (validVariants.length > 0) {
        const variantInserts = validVariants.map((v) => {
          const parsedVarPrice = parseNumericInput(v.price);
          return {
            product_id: productData.id,
            image_url: v.image_url || null,
            variant_name: v.variant_name.trim() || "Option",
            variant_value: v.variant_value.trim(),
            sku: v.sku.trim() || null,
            price:
              !parsedVarPrice.isEmpty &&
              parsedVarPrice.isValid &&
              parsedVarPrice.value > 0
                ? roundMoney(parsedVarPrice.value)
                : null,
            stock_multiplier: v.stock_multiplier || 1,
            stock: anyVariantStock ? Math.max(0, Math.floor(parseNumericInput(v.stock ?? "").value)) : null,
          };
        });
        let { error: variantError } = await supabase
          .from("product_variants")
          .insert(variantInserts);
        if (variantError && /stock/i.test(variantError.message || "")) {
          // 23_variant_stock.sql not run yet: save without per-variant stock
          ({ error: variantError } = await supabase
            .from("product_variants")
            .insert(variantInserts.map((v) => {
              const rest = { ...v };
              delete (rest as { stock?: unknown }).stock;
              return rest;
            })));
        }
        if (variantError) {
          console.error("Variant insert error:", variantError);
        }
      }
    }

    // Sync initial stock intake record into purchase_orders
    if (!productToEdit && parsedStock > 0) {
      const totalCost = calculateLineTotal(trueLandedCost, parsedStock);
      await supabase.from("purchase_orders").insert([
        {
          product_id: productData?.id || null,
          product_name: name.trim(),
          supplier_name: supplierName.trim() || "Direct Intake",
          quantity: parsedStock,
          remaining_quantity: parsedStock,
          cost_cny: costCurrency === "CNY" ? roundMoney(numericCostCNY) : 0,
          cost_bdt: costBDT,
          shipping_bdt: roundMoney(numericShippingBDT),
          total_cost: totalCost,
          selling_price: roundMoney(parsedPrice.value),
          payment_method: purchasePaymentMethod,
          received_by: "Store Manager",
          status: "Received",
        },
      ]);
    } else if (productToEdit && productData?.id) {
      const { data: existingPOs } = await supabase
        .from("purchase_orders")
        .select("id, quantity")
        .eq("product_id", productData.id)
        .order("created_at", { ascending: true });

      if (!existingPOs || existingPOs.length === 0) {
        if (parsedStock > 0) {
          await supabase.from("purchase_orders").insert([
            {
              product_id: productData.id,
              product_name: name.trim(),
              supplier_name: "Direct Intake",
              quantity: parsedStock,
              remaining_quantity: parsedStock,
              cost_cny: costCurrency === "CNY" ? roundMoney(numericCostCNY) : 0,
              cost_bdt: costBDT,
              shipping_bdt: roundMoney(numericShippingBDT),
              total_cost: calculateLineTotal(trueLandedCost, parsedStock),
              selling_price: roundMoney(parsedPrice.value),
              payment_method: "Cash",
              received_by: "Store Manager",
              status: "Received",
            },
          ]);
        }
      } else if (existingPOs.length === 1) {
        await supabase
          .from("purchase_orders")
          .update({
            product_name: name.trim(),
            quantity: parsedStock,
            remaining_quantity: parsedStock,
            cost_bdt: roundMoney(trueLandedCost),
            total_cost: calculateLineTotal(trueLandedCost, parsedStock),
            selling_price: roundMoney(parsedPrice.value),
          })
          .eq("id", existingPOs[0].id);
      } else {
        for (const po of existingPOs) {
          const poQty = Math.max(0, Number(po.quantity) || 0);
          await supabase
            .from("purchase_orders")
            .update({
              product_name: name.trim(),
              cost_bdt: roundMoney(trueLandedCost),
              total_cost: calculateLineTotal(trueLandedCost, poQty),
              selling_price: roundMoney(parsedPrice.value),
            })
            .eq("id", po.id);
        }
      }
    }

    // Compute & save browser-side CLIP embeddings for up to 3 reference images
    if (productData?.id) {
      const allUrls = [imageUrl, ...extraImageUrls]
        .map((u) => u.trim())
        .filter((u) => Boolean(u) && u.startsWith("http"))
        .slice(0, MAX_IMAGES_PER_PRODUCT);

      if (allUrls.length > 0 || productToEdit) {
        try {
          await replaceProductEmbeddings(
            supabase,
            String(productData.id),
            allUrls.map((u) => ({
              imageUrl: u,
              blob: imageBlobsRef.current.get(u),
            }))
          );
        } catch (embErr) {
          console.warn("Visual search embedding generation skipped:", embErr);
        }
      }
    }

    setLoading(false);
    onSuccess();
    if (addAnother && !productToEdit) {
      setName("");
      setBarcode(randomBarcode());
      setStock("");
      setDirectCostBDT("");
      setCostCNY("");
      setShippingBDT("");
      setSellingPriceBDT("");
      setTargetMargin("");
      setImageUrl("");
      setExtraImageUrls([]);
      imageBlobsRef.current.clear();
      setImageEnhanced(false);
      setBrand("");
      setDescription("");
      setVariants([]);
      setOptionGroups(cloneGroups());
      setComboEdits({});
      setRemovedCombos([]);
      return;
    }
    onClose();
  };

  if (!isOpen) return null;

  const showProfit = trueLandedCost > 0 && numericSellingPriceBDT > 0;
  const activeMargin = targetMargin ? Number(targetMargin) : null;
  const printBarcode = async () => {
    try {
      const printer = await import("@/lib/printer");
      if (printer.isWebUsbSupported()) {
        const st = printer.getStatus();
        if (st.connected || (await printer.autoReconnectPrinter())) {
          await printer.printLabel({ productName: name || "Product", price: numericSellingPriceBDT, barcode }, 1);
          return;
        }
      }
    } catch {
      // Fall back to the system print dialog
    }
    handlePrintBarcode();
  };

  const inputCls =
    "w-full h-11 rounded-xl border border-[#e6e1d8] bg-white px-3.5 text-sm text-gray-900 placeholder:text-gray-400 outline-none focus:border-[#c4552c]";
  const labelCls = "mb-1.5 block text-[13px] font-semibold text-gray-800";
  const maxExtras = imageUrl ? MAX_IMAGES_PER_PRODUCT - 1 : MAX_IMAGES_PER_PRODUCT;

  return (
    <div className="fixed inset-0 z-50 flex items-stretch sm:items-center justify-center sm:p-4 bg-gray-900/50 backdrop-blur-xs">
      <div className="bg-white w-full sm:max-w-[760px] h-dvh sm:h-auto sm:max-h-[92vh] sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="shrink-0 border-b border-[#f0ece5] px-4 sm:px-6 py-3.5 sm:py-4 flex items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            aria-label={t("ap.close")}
            className="sm:hidden w-9 h-9 -ml-1 flex items-center justify-center rounded-lg text-gray-800 hover:bg-gray-100"
          >
            <X className="w-5 h-5" />
          </button>
          <div className="flex-1 min-w-0">
            <h2 className="font-display text-lg sm:text-xl font-bold text-gray-900">{productToEdit ? t("ap.editTitle") : t("ap.title")}</h2>
            <p className="hidden sm:block text-[13px] text-gray-500">{t("ap.subtitle")}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("ap.close")}
            className="hidden sm:flex w-10 h-10 items-center justify-center rounded-xl text-gray-600 hover:bg-gray-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 sm:px-6 py-5 space-y-4">
          {errorMsg && (
            <p role="alert" className="rounded-xl border border-red-100 bg-red-50 px-3.5 py-2.5 text-[13px] font-semibold text-red-700">
              {errorMsg}
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-4 sm:gap-5">
            {/* Photo */}
            <div className="space-y-2">
              <label
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files?.[0];
                  if (f) void handleImageFile(f);
                }}
                className="relative flex h-40 sm:h-auto sm:aspect-square cursor-pointer flex-col items-center justify-center overflow-hidden rounded-2xl border border-dashed border-[#d9d3c9] bg-[#f6f4f0] text-center hover:border-[#c4552c]"
              >
                <input type="file" accept="image/*" className="hidden" onChange={handleImageUpload} disabled={uploadingImage} />
                {imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={imageUrl} alt={name || "Product"} className="absolute inset-0 h-full w-full object-contain bg-white" />
                ) : (
                  <>
                    <ImageIcon className="mb-2 h-6 w-6 text-gray-600" />
                    <span className="text-[13px] font-semibold text-gray-800">{t("ap.addPhoto")}</span>
                    <span className="text-[11px] text-gray-500">{t("ap.dropHere")}</span>
                  </>
                )}
                {(uploadingImage || aiProcessing) && (
                  <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-white/85 px-3 text-[11px] font-semibold text-gray-700">
                    <Loader2 className="h-5 w-5 animate-spin text-[#c4552c]" />
                    {aiStatusText || t("ap.uploading")}
                  </span>
                )}
                {imageUrl && !uploadingImage && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      setImageUrl("");
                      setImageEnhanced(false);
                    }}
                    aria-label={t("ap.removePhoto")}
                    className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-white/90 text-gray-700 shadow-sm hover:text-red-600"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </label>
              <div className="flex gap-2">
                <label className="flex h-10 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#e6e1d8] bg-white text-[13px] font-semibold text-gray-900 hover:bg-[#faf8f5]">
                  <input type="file" accept="image/*" capture="environment" className="hidden" onChange={handleImageUpload} disabled={uploadingImage} />
                  <Camera className="h-4 w-4" />
                  {t("ap.camera")}
                </label>
                <label
                  title={t("ap.addAngle")}
                  aria-label={t("ap.addAngle")}
                  className={`flex h-10 w-10 items-center justify-center rounded-xl border border-dashed border-[#d9d3c9] text-gray-600 ${
                    extraImageUrls.length >= maxExtras || uploadingExtraImage ? "opacity-40" : "cursor-pointer hover:bg-[#faf8f5]"
                  }`}
                >
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleExtraImageUpload}
                    disabled={extraImageUrls.length >= maxExtras || uploadingExtraImage}
                  />
                  {uploadingExtraImage ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                </label>
              </div>
              {extraImageUrls.length > 0 && (
                <div className="flex gap-1.5">
                  {extraImageUrls.map((u) => (
                    <div key={u} className="relative h-12 w-12 overflow-hidden rounded-lg border border-[#ebe7e0]">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={u} alt="" className="h-full w-full object-cover" />
                      <button
                        type="button"
                        onClick={() => setExtraImageUrls((prev) => prev.filter((x) => x !== u))}
                        aria-label={t("ap.removePhoto")}
                        className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-white/90 text-gray-700"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {imageUrl && (
                <button
                  type="button"
                  onClick={handleAnalyzeImage}
                  disabled={analyzingImage}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#fbeae2] py-2 text-[12px] font-semibold text-[#9a3f1e] disabled:opacity-60"
                >
                  {analyzingImage ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  {t("ap.fillFromPhoto")}
                </button>
              )}
            </div>

            {/* Name / category / unit */}
            <div className="space-y-3.5">
              <div>
                <label className={labelCls}>
                  {t("ap.name")} <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t("ap.namePlaceholder")}
                  className={inputCls}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>{t("ap.category")}</label>
                  <SelectWithAdd
                    value={category}
                    options={categories}
                    onChange={setCategory}
                    onAdd={(v) => {
                      setCategories((prev) => (prev.includes(v) ? prev : [...prev, v]));
                      setCategory(v);
                    }}
                    addLabel={t("ap.newCategory")}
                    cancelLabel={t("ap.cancel")}
                  />
                </div>
                <div>
                  <label className={labelCls}>{t("ap.unit")}</label>
                  <SelectWithAdd
                    value={unit}
                    options={units}
                    onChange={setUnit}
                    onAdd={(v) => {
                      setUnits((prev) => (prev.includes(v) ? prev : [...prev, v]));
                      setUnit(v);
                    }}
                    addLabel={t("ap.newUnit")}
                    cancelLabel={t("ap.cancel")}
                  />
                </div>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2.5 rounded-full border border-[#e6e1d8] bg-white px-3 py-2">
                <input type="checkbox" checked={useAI} onChange={(e) => setUseAI(e.target.checked)} className="sr-only" />
                <span
                  className={`flex h-5 w-5 items-center justify-center rounded-md border ${
                    useAI ? "border-[#c4552c] bg-[#c4552c] text-white" : "border-[#d9d3c9] bg-white"
                  }`}
                >
                  {useAI && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                </span>
                <span className="text-[13px] font-medium text-gray-800">{t("ap.whiteBg")}</span>
                {imageEnhanced && <span className="text-[11px] font-semibold text-[#2f7d4f]">✓</span>}
              </label>
            </div>
          </div>

          {/* Pricing */}
          <div className="rounded-2xl bg-[#f6f4f0] p-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div>
                <label className={labelCls}>{t("ap.cost")}</label>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-gray-500">৳</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={costCurrency === "CNY" ? String(costBDT || "") : directCostBDT}
                    onChange={(e) => setDirectCostBDT(e.target.value)}
                    disabled={costCurrency === "CNY"}
                    placeholder="0"
                    className={`${inputCls} pl-8 disabled:bg-[#faf8f5]`}
                  />
                </div>
              </div>
              <div>
                <label className={labelCls}>
                  {t("ap.price")} <span className="text-red-600">*</span>
                </label>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-gray-500">৳</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={sellingPriceBDT}
                    onChange={(e) => {
                      setSellingPriceBDT(e.target.value);
                      setTargetMargin("");
                    }}
                    placeholder="0"
                    className={`${inputCls} pl-8`}
                  />
                </div>
              </div>
              <div className="col-span-2 sm:col-span-1">
                <label className={labelCls}>{t("ap.stock")}</label>
                {variantRowsActive && (anyVariantStock || !productToEdit) ? (
                  <div className="flex h-11 items-center rounded-xl border border-dashed border-[#d9d3c9] px-3.5 text-[13px] text-gray-600">
                    {anyVariantStock ? t("ap.stockTotal", { count: variantStockTotal }) : t("ap.stockPerVariant")}
                  </div>
                ) : (
                  <input
                    type="text"
                    inputMode="numeric"
                    value={stock}
                    onChange={(e) => setStock(e.target.value.replace(/[^\d]/g, ""))}
                    placeholder="0"
                    className={inputCls}
                  />
                )}
              </div>
            </div>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-[12px] text-gray-600">{t("ap.priceForMargin")}</span>
                {[20, 30, 40, 50].map((m) => (
                  <button
                    key={m}
                    type="button"
                    disabled={trueLandedCost <= 0}
                    onClick={() => setTargetMargin(String(m))}
                    className={`h-8 rounded-lg border px-2.5 text-[12px] font-semibold disabled:opacity-50 ${
                      activeMargin === m ? "border-[#c4552c] bg-[#fbeae2] text-[#9a3f1e]" : "border-[#e6e1d8] bg-white text-gray-800"
                    }`}
                  >
                    {m}%
                  </button>
                ))}
              </div>
              <p className={`text-[12px] ${showProfit ? (expectedProfit < 0 ? "font-semibold text-red-700" : "font-semibold text-[#2f7d4f]") : "text-gray-500"}`}>
                {showProfit
                  ? t("ap.profitLine", { amount: expectedProfit.toFixed(2), pct: Math.round(profitMargin) })
                  : t("ap.profitHint")}
              </p>
            </div>
          </div>

          {/* Variants */}
          <section className="rounded-2xl border border-[#ebe7e0] p-4">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#fbeae2] text-[#c4552c] sm:hidden">
                <Layers className="h-4 w-4" />
              </span>
              <div className="flex-1">
                <h3 className="font-display text-[15px] font-bold text-gray-900">{t("ap.variants")}</h3>
                <p className="text-[11px] text-gray-500 sm:hidden">{t("ap.variantsHint")}</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={variantsOn}
                aria-label={t("ap.variants")}
                onClick={() => setProductType(variantsOn ? "Single Product" : "Variable Product")}
                className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${variantsOn ? "bg-[#4c9a64]" : "bg-[#d9d3c9]"}`}
              >
                <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${variantsOn ? "left-6" : "left-1"}`} />
              </button>
            </div>

            {variantsOn && (
              <div className="mt-4 space-y-4">
                {optionGroups.map((g, gi) => (
                  <div key={g.name}>
                    <p className="mb-2 text-[12px] font-medium text-gray-600">{g.name}</p>
                    <div className="flex flex-wrap gap-1.5">
                      {g.options.map((opt) => {
                        const on = g.selected.includes(opt);
                        return (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => toggleOption(gi, opt)}
                            className={`h-9 min-w-[40px] rounded-full border px-3 text-[13px] font-semibold transition-colors ${
                              on ? "border-[#e0a88f] bg-[#fbeae2] text-[#9a3f1e]" : "border-[#e6e1d8] bg-white text-gray-800 hover:bg-[#faf8f5]"
                            }`}
                          >
                            {on && "✓ "}
                            {opt}
                          </button>
                        );
                      })}
                      <InlineAdd label={t("ap.add")} placeholder={t("ap.addValue")} onAdd={(v) => addOption(gi, v)} />
                    </div>
                  </div>
                ))}
                <InlineAdd label={t("ap.customOption")} placeholder={t("ap.customOptionPlaceholder")} onAdd={addGroup} wide />

                {variantRows.length > 0 && (
                  <>
                    {/* Desktop table */}
                    <div className="hidden sm:block overflow-hidden rounded-xl border border-[#ebe7e0]">
                      <table className="w-full text-left">
                        <thead>
                          <tr className="bg-[#f6f4f0] text-[11px] font-semibold text-gray-500">
                            <th className="px-3 py-2.5">{t("ap.colVariant")}</th>
                            <th className="px-2 py-2.5">{t("ap.colPrice")}</th>
                            <th className="px-2 py-2.5">{t("ap.colStock")}</th>
                            <th className="px-2 py-2.5">{t("ap.colBarcode")}</th>
                            <th className="w-10" />
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#f0ece5]">
                          {variantRows.map((r) => (
                            <tr key={r.key}>
                              <td className="px-3 py-2 text-[13px] font-semibold text-gray-900">{r.value || r.name}</td>
                              <td className="px-2 py-2">
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  value={r.price}
                                  onChange={(e) => setRowField(r, "price", e.target.value)}
                                  placeholder={t("ap.sameAsProduct")}
                                  className="h-10 w-[130px] rounded-lg border border-[#e6e1d8] px-2.5 text-[13px] outline-none focus:border-[#c4552c]"
                                />
                              </td>
                              <td className="px-2 py-2">
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  value={r.stock}
                                  onChange={(e) => setRowField(r, "stock", e.target.value.replace(/[^\d]/g, ""))}
                                  placeholder="0"
                                  className="h-10 w-[90px] rounded-lg border border-[#e6e1d8] px-2.5 text-[13px] outline-none focus:border-[#c4552c]"
                                />
                              </td>
                              <td className="px-2 py-2 font-mono text-[12px] text-gray-600">{r.sku}</td>
                              <td className="px-2 py-2 text-center">
                                <button
                                  type="button"
                                  onClick={() => removeRow(r)}
                                  aria-label={t("ap.removeVariant")}
                                  className="flex h-8 w-8 items-center justify-center rounded-lg text-red-500 hover:bg-red-50"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <p className="border-t border-[#f0ece5] px-3 py-2 text-[11px] text-gray-500">
                        {t("ap.variantsFooter", { count: variantRows.length })}
                      </p>
                    </div>

                    {/* Mobile cards */}
                    <div className="space-y-2 sm:hidden">
                      <p className="text-[12px] font-medium text-gray-600">{t("ap.variantCount", { count: variantRows.length })}</p>
                      {variantRows.map((r) => (
                        <div key={r.key} className="rounded-xl border border-[#ebe7e0] p-3">
                          <div className="mb-2 flex items-center gap-2">
                            <span className="flex-1 text-[13px] font-semibold text-gray-900">{r.value || r.name}</span>
                            <span className="font-mono text-[11px] text-gray-500">{r.sku}</span>
                            <button
                              type="button"
                              onClick={() => removeRow(r)}
                              aria-label={t("ap.removeVariant")}
                              className="flex h-7 w-7 items-center justify-center rounded-lg text-red-500"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <input
                              type="text"
                              inputMode="decimal"
                              value={r.price}
                              onChange={(e) => setRowField(r, "price", e.target.value)}
                              placeholder={t("ap.pricePlaceholderMobile")}
                              aria-label={t("ap.colPrice")}
                              className="h-10 rounded-lg border border-[#e6e1d8] px-2.5 text-[13px] outline-none focus:border-[#c4552c]"
                            />
                            <input
                              type="text"
                              inputMode="numeric"
                              value={r.stock}
                              onChange={(e) => setRowField(r, "stock", e.target.value.replace(/[^\d]/g, ""))}
                              placeholder={t("ap.stockPlaceholderMobile")}
                              aria-label={t("ap.colStock")}
                              className="h-10 rounded-lg border border-[#e6e1d8] px-2.5 text-[13px] outline-none focus:border-[#c4552c]"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </section>

          {/* More details */}
          <div>
            <button
              type="button"
              onClick={() => setShowMore((v) => !v)}
              className="flex items-center gap-2 py-1 text-[14px] font-semibold text-gray-900"
            >
              <ChevronRight className={`h-4 w-4 transition-transform ${showMore ? "rotate-90" : ""}`} />
              {t("ap.moreDetails")}
            </button>
            {showMore && (
              <div className="mt-3 space-y-3.5 rounded-2xl border border-[#ebe7e0] p-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>{t("ap.barcode")}</label>
                    <div className="flex gap-2">
                      <input type="text" value={barcode} onChange={(e) => setBarcode(e.target.value)} className={`${inputCls} font-mono`} />
                      {barcode && (
                        <button
                          type="button"
                          onClick={printBarcode}
                          title={t("ap.printBarcode")}
                          aria-label={t("ap.printBarcode")}
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#e6e1d8] text-gray-700 hover:bg-[#faf8f5]"
                        >
                          <Printer className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div>
                    <label className={labelCls}>{t("ap.brand")}</label>
                    <input type="text" value={brand} onChange={(e) => setBrand(e.target.value)} placeholder={t("ap.optional")} className={inputCls} />
                  </div>
                </div>
                <div>
                  <label className={labelCls}>{t("ap.description")}</label>
                  <textarea
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    rows={2}
                    placeholder={t("ap.optional")}
                    className="w-full rounded-xl border border-[#e6e1d8] bg-white px-3.5 py-2.5 text-sm outline-none focus:border-[#c4552c]"
                  />
                </div>

                <div>
                  <label className={labelCls}>{t("ap.importCost")}</label>
                  <div className="mb-2 inline-flex rounded-lg bg-[#f1eee8] p-0.5">
                    {(["BDT", "CNY"] as const).map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setCostCurrency(c)}
                        className={`h-8 rounded-md px-3 text-[12px] font-semibold ${costCurrency === c ? "bg-white text-gray-900 shadow-sm" : "text-gray-600"}`}
                      >
                        {c === "BDT" ? t("ap.localCost") : t("ap.chinaCost")}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {costCurrency === "CNY" && (
                      <>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={costCNY}
                          onChange={(e) => setCostCNY(e.target.value)}
                          placeholder={t("ap.cnyPlaceholder")}
                          aria-label={t("ap.cnyPlaceholder")}
                          className={inputCls}
                        />
                        <input
                          type="text"
                          inputMode="decimal"
                          value={bankRate}
                          onChange={(e) => setBankRate(e.target.value)}
                          placeholder={t("ap.ratePlaceholder")}
                          aria-label={t("ap.ratePlaceholder")}
                          className={inputCls}
                        />
                      </>
                    )}
                    <input
                      type="text"
                      inputMode="decimal"
                      value={shippingBDT}
                      onChange={(e) => setShippingBDT(e.target.value)}
                      placeholder={t("ap.shippingPlaceholder")}
                      aria-label={t("ap.shippingPlaceholder")}
                      className={inputCls}
                    />
                  </div>
                  {trueLandedCost > 0 && (
                    <p className="mt-1.5 text-[11px] text-gray-500">{t("ap.landedCost", { amount: trueLandedCost.toFixed(2) })}</p>
                  )}
                </div>

                {!productToEdit && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className={labelCls}>{t("ap.supplier")}</label>
                      <input type="text" value={supplierName} onChange={(e) => setSupplierName(e.target.value)} placeholder={t("ap.optional")} className={inputCls} />
                    </div>
                    <div>
                      <label className={labelCls}>{t("ap.paidWith")}</label>
                      <select
                        value={purchasePaymentMethod}
                        onChange={(e) => setPurchasePaymentMethod(e.target.value as "Cash" | "Card" | "Mobile Banking")}
                        className={inputCls}
                      >
                        <option value="Cash">{t("ap.payCash")}</option>
                        <option value="Card">{t("ap.payCard")}</option>
                        <option value="Mobile Banking">{t("ap.payMobile")}</option>
                      </select>
                    </div>
                  </div>
                )}

                <div>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] font-semibold text-gray-800">
                    <input
                      type="checkbox"
                      checked={hasWarranty}
                      onChange={(e) => setHasWarranty(e.target.checked)}
                      className="h-4 w-4 accent-[#c4552c]"
                    />
                    {t("ap.hasWarranty")}
                  </label>
                  {hasWarranty && (
                    <input
                      type="text"
                      value={warranty}
                      onChange={(e) => setWarranty(e.target.value)}
                      placeholder={t("ap.warrantyPlaceholder")}
                      className={`${inputCls} mt-2`}
                    />
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Hidden barcode label for the system print dialog */}
        <div className="hidden">
          <div ref={barcodePrintRef} className="flex flex-col items-center justify-between p-2 bg-white w-[384px] h-[160px]" style={{ pageBreakInside: "avoid" }}>
            <div className="text-center w-full mb-1">
              <h2 className="font-black italic text-3xl text-black m-0" style={{ fontFamily: "'Arial Black', Impact, sans-serif" }}>
                RIZQ
              </h2>
            </div>
            <div className="flex justify-center w-full">
              {barcode ? (
                <Barcode value={barcode.length < 8 ? barcode.padStart(8, "0") : barcode} width={1.8} height={55} fontSize={14} margin={0} displayValue />
              ) : null}
            </div>
            <div className="flex justify-between items-end w-full mt-2 px-1">
              <div className="text-left w-[65%]">
                <p className="text-sm font-bold text-black leading-tight line-clamp-2">{name || "Product"}</p>
              </div>
              <div className="text-right w-[35%]">
                <p className="text-xl font-bold text-black m-0">৳ {numericSellingPriceBDT.toFixed(2)}</p>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="shrink-0 border-t border-[#f0ece5] bg-[#faf8f5] px-4 sm:px-6 py-3.5 flex items-center gap-2" style={{ paddingBottom: "max(14px, env(safe-area-inset-bottom))" }}>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[46px] px-3 sm:px-4 rounded-xl text-sm font-semibold text-gray-700 hover:bg-gray-100"
          >
            {t("ap.cancel")}
          </button>
          <div className="flex-1" />
          {!productToEdit && (
            <button
              type="button"
              onClick={() => handleSubmit(true)}
              disabled={loading || uploadingImage}
              className="min-h-[46px] px-3.5 sm:px-5 rounded-xl border border-[#e6e1d8] bg-white text-[13px] sm:text-sm font-semibold text-gray-900 hover:bg-gray-50 disabled:opacity-50"
            >
              {t("ap.saveAnother")}
            </button>
          )}
          <button
            type="button"
            onClick={() => handleSubmit(false)}
            disabled={loading || uploadingImage}
            className="min-h-[46px] px-4 sm:px-6 rounded-xl bg-[#c4552c] text-[13px] sm:text-sm font-semibold text-white hover:bg-[#ad4823] disabled:opacity-50 flex items-center gap-2"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            {loading ? t("ap.saving") : productToEdit ? t("ap.saveChanges") : t("ap.save")}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Select with a "+" button that swaps to an inline "new value" input. */
function SelectWithAdd({
  value,
  options,
  onChange,
  onAdd,
  addLabel,
  cancelLabel,
}: {
  value: string;
  options: string[];
  onChange: (v: string) => void;
  onAdd: (v: string) => void;
  addLabel: string;
  cancelLabel: string;
}) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const save = () => {
    const v = draft.trim();
    if (v) onAdd(v);
    setAdding(false);
    setDraft("");
  };
  if (adding) {
    return (
      <div className="flex gap-1.5">
        <input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              save();
            }
            if (e.key === "Escape") setAdding(false);
          }}
          placeholder={addLabel}
          aria-label={addLabel}
          className="h-11 min-w-0 flex-1 rounded-xl border border-[#c4552c] bg-white px-3 text-sm outline-none"
        />
        <button type="button" onClick={save} aria-label={addLabel} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#c4552c] text-white">
          <Check className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setAdding(false)}
          aria-label={cancelLabel}
          className="hidden sm:flex h-11 w-9 shrink-0 items-center justify-center rounded-xl text-gray-500 hover:bg-gray-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    );
  }
  return (
    <div className="flex gap-1.5">
      <div className="relative min-w-0 flex-1">
        <select
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="h-11 w-full appearance-none truncate rounded-xl border border-[#e6e1d8] bg-white pl-3.5 pr-8 text-sm text-gray-900 outline-none focus:border-[#c4552c]"
        >
          {options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
        <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
      </div>
      <button
        type="button"
        onClick={() => setAdding(true)}
        aria-label={addLabel}
        title={addLabel}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#e6e1d8] bg-white text-gray-700 hover:bg-[#faf8f5]"
      >
        <Plus className="h-4 w-4" />
      </button>
    </div>
  );
}

/** Dashed "+ Add" chip that turns into a small input. */
function InlineAdd({ label, placeholder, onAdd, wide = false }: { label: string; placeholder: string; onAdd: (v: string) => void; wide?: boolean }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const save = () => {
    if (draft.trim()) onAdd(draft.trim());
    setDraft("");
    setOpen(false);
  };
  if (open) {
    return (
      <span className="inline-flex items-center gap-1">
        <input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              save();
            }
            if (e.key === "Escape") {
              setDraft("");
              setOpen(false);
            }
          }}
          placeholder={placeholder}
          aria-label={placeholder}
          className={`h-9 rounded-full border border-[#c4552c] bg-white px-3 text-[13px] outline-none ${wide ? "w-56" : "w-28"}`}
        />
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={() => setOpen(true)}
      className={`h-9 rounded-full border border-dashed px-3 text-[13px] font-semibold ${
        wide ? "border-[#d9d3c9] text-gray-800 hover:bg-[#faf8f5]" : "border-[#c4552c] text-[#9a3f1e] hover:bg-[#fbeae2]"
      }`}
    >
      {wide ? label : `+ ${label}`}
    </button>
  );
}
